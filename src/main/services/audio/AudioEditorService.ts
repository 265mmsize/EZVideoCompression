import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  audioEditFilter,
  audioEditSchema,
  type AudioEditRequest,
  type AudioEditorSource,
  type AudioEditJob,
  type AudioEditorTrack,
} from '../../../shared/audioEditor';
import type { FFmpegProcessService, RunResult } from '../FFmpegProcessService';
import type { ToolPaths } from '../JobRunner';
import type { MediaTokenRegistry } from '../library/MediaTokenRegistry';
import { AppError } from '../AppError';
import {
  assertDiskSpace,
  finalizeFile,
  isSamePath,
  removeAppTempFile,
  tempOutputPath,
} from '../FileFinalizeService';

interface SourceEntry {
  value: AudioEditorSource;
  file: string;
  sizeBytes: number;
  mtimeMs: number;
}
interface ProbeData {
  format?: { duration?: string };
  streams?: Array<{
    index: number;
    codec_type?: string;
    codec_name?: string;
    sample_rate?: string;
    channels?: number;
    bits_per_sample?: number;
    bits_per_raw_sample?: string;
    duration?: string;
  }>;
}
const MAX_DURATION = 43200,
  WAVE_BUCKETS = 12000,
  MAX_PEAKS = 16384;
const PRIVATE_PREFIX = 'audio-edit:';
const isAborted = (signal: AbortSignal): boolean => signal.aborted;

/** One source and one cancellable FFmpeg job. No full PCM is buffered in Main or Renderer. */
export class AudioEditorService {
  private source: SourceEntry | null = null;
  private job: AudioEditJob | null = null;
  private controller: AbortController | null = null;
  private readonly pending = new Set<Promise<unknown>>();
  private readonly previews = new Set<string>();
  private generation = 0;
  private closing = false;
  private encoderPath = '';
  private readonly cacheDir: string;
  constructor(
    private readonly deps: {
      proc: FFmpegProcessService;
      tools: () => ToolPaths;
      tokens: MediaTokenRegistry;
      tempRoot: string;
      canAccess?: () => boolean;
      accessVersion?: () => number;
    },
  ) {
    this.cacheDir = path.join(deps.tempRoot, 'audio-editor');
    fs.mkdirSync(this.cacheDir, { recursive: true });
    for (const name of fs.readdirSync(this.cacheDir))
      if (/^ae-[0-9a-f-]{36}\.wav$/.test(name)) {
        try {
          fs.unlinkSync(path.join(this.cacheDir, name));
        } catch {
          this.previews.add(path.join(this.cacheDir, name));
        }
      }
  }
  private track<T>(work: Promise<T>): Promise<T> {
    this.pending.add(work);
    void work.then(
      () => this.pending.delete(work),
      () => this.pending.delete(work),
    );
    return work;
  }
  private access(): void {
    if (this.closing || (this.deps.canAccess && !this.deps.canAccess()))
      throw new AppError('AUTH_REQUIRED');
  }
  private checkResult(result: RunResult): void {
    if (result.cancelled) throw new AppError('CANCELLED');
    if (result.exitCode !== 0 || result.timedOut || result.stalled)
      throw new AppError(
        'ENCODE_FAILED',
        '오디오 처리를 완료하지 못했습니다. 파일 손상·연결·지원 형식을 확인하세요.',
      );
  }
  private async probe(file: string, signal: AbortSignal): Promise<AudioEditorTrack[]> {
    const result = await this.deps.proc.run(
      this.deps.tools().ffprobe,
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'file,pipe',
        '-select_streams',
        'a',
        '-show_entries',
        'format=duration:stream=index,codec_type,codec_name,sample_rate,channels,bits_per_raw_sample,bits_per_sample,duration',
        '-of',
        'json',
        '-i',
        file,
      ],
      { captureStdout: true, timeoutMs: 30000, signal },
    );
    this.checkResult(result);
    const data = JSON.parse(result.stdout) as ProbeData;
    const streams = data.streams ?? [];
    if (!streams.length || streams.length > 64)
      throw new AppError('UNSUPPORTED_INPUT', '편집 가능한 오디오 트랙이 없습니다.');
    return streams.map((stream) => {
      const duration = Number(stream.duration ?? data.format?.duration),
        rate = Number(stream.sample_rate),
        channels = stream.channels ?? 0;
      if (
        !Number.isFinite(duration) ||
        duration <= 0 ||
        duration > MAX_DURATION ||
        !Number.isInteger(rate) ||
        rate < 8000 ||
        rate > 192000 ||
        channels < 1 ||
        channels > 8 ||
        !Number.isInteger(stream.index) ||
        stream.index < 0 ||
        stream.index > 65535
      )
        throw new AppError(
          'UNSUPPORTED_INPUT',
          'MVP는 길이가 확인된 12시간 이하, 8~192kHz, 최대 8채널 입력을 지원합니다.',
        );
      const bits = Number(stream.bits_per_raw_sample) || Number(stream.bits_per_sample);
      return {
        index: stream.index,
        codec: (stream.codec_name ?? 'unknown').slice(0, 64),
        sampleRate: rate,
        channels,
        bitDepth: bits > 0 ? bits : null,
        duration,
      };
    });
  }
  open(file: string, verify: () => void): Promise<AudioEditorSource> {
    return this.track(this.openNow(file, verify));
  }
  private async openNow(file: string, verify: () => void): Promise<AudioEditorSource> {
    this.access();
    verify();
    const prior = [...this.pending];
    this.cancel();
    const epoch = ++this.generation,
      accessVersion = this.deps.accessVersion?.(),
      controller = new AbortController();
    this.controller = controller;
    try {
      await Promise.allSettled(prior);
      if (isAborted(controller.signal) || epoch !== this.generation)
        throw new AppError('CANCELLED');
      const canonical = await fs.promises.realpath(file),
        stat = await fs.promises.stat(canonical);
      if (!stat.isFile()) throw new AppError('INPUT_UNREADABLE');
      const tracks = await this.probe(canonical, controller.signal);
      this.access();
      verify();
      if (
        epoch !== this.generation ||
        isAborted(controller.signal) ||
        accessVersion !== this.deps.accessVersion?.()
      )
        throw new AppError('CANCELLED');
      const current = await fs.promises.stat(canonical);
      this.access();
      verify();
      if (
        epoch !== this.generation ||
        isAborted(controller.signal) ||
        accessVersion !== this.deps.accessVersion?.()
      )
        throw new AppError('CANCELLED');
      if (stat.size !== current.size || Math.floor(stat.mtimeMs) !== Math.floor(current.mtimeMs))
        throw new AppError('INPUT_CHANGED');
      const value = { id: randomUUID(), name: path.basename(canonical), tracks };
      this.deps.tokens.revokePrefix(PRIVATE_PREFIX);
      this.job = null;
      this.source = { value, file: canonical, sizeBytes: stat.size, mtimeMs: stat.mtimeMs };
      return value;
    } finally {
      if (this.controller === controller) this.controller = null;
    }
  }
  private entry(id: string, trackIndex: number): { source: SourceEntry; track: AudioEditorTrack } {
    this.access();
    const source = this.source;
    const track = source?.value.tracks.find((value) => value.index === trackIndex);
    if (!source || source.value.id !== id || !track) throw new AppError('MEDIA_NOT_FOUND');
    return { source, track };
  }
  status(id: string): AudioEditJob {
    this.access();
    if (!this.job || this.job.id !== id) throw new AppError('MEDIA_NOT_FOUND');
    return structuredClone(this.job);
  }
  cancel(): void {
    this.generation++;
    this.controller?.abort();
  }
  clear(): void {
    this.cancel();
    this.source = null;
    this.job = null;
    this.deps.tokens.revokePrefix(PRIVATE_PREFIX);
  }
  waveform(sourceId: string, trackIndex: number): AudioEditJob {
    const { source, track } = this.entry(sourceId, trackIndex);
    return this.start(source, 'waveform', async (job, signal, check) => {
      const samples = Math.max(1, Math.ceil((track.duration * track.sampleRate) / WAVE_BUCKETS)),
        peaks: number[] = [];
      const result = await this.deps.proc.run(
        this.deps.tools().ffmpeg,
        [
          '-n',
          '-hide_banner',
          '-loglevel',
          'info',
          '-nostdin',
          '-protocol_whitelist',
          'file,pipe',
          '-i',
          source.file,
          '-map',
          `0:${trackIndex}`,
          '-vn',
          '-sn',
          '-dn',
          '-af',
          `asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp,asetnsamples=n=${samples}:p=0,astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=Peak_level,ametadata=mode=print:key=lavfi.astats.Overall.Peak_level`,
          '-f',
          'null',
          '-',
        ],
        {
          signal,
          timeoutMs: 1800000,
          onStderrLine: (line) => {
            if (signal.aborted) return;
            const stamp = /pts_time:([0-9.]+)/.exec(line);
            if (stamp) job.progress = Math.min(0.99, Number(stamp[1]) / track.duration);
            const peak = /lavfi\.astats\.Overall\.Peak_level=(-?inf|[-+\d.e]+)/i.exec(line);
            if (peak) {
              if (peaks.length >= MAX_PEAKS) {
                this.controller?.abort();
                return;
              }
              const db = Number(peak[1]);
              peaks.push(Number.isFinite(db) ? Math.min(1, Math.pow(10, db / 20)) : 0);
            }
          },
        },
      );
      this.checkResult(result);
      await check();
      if (!peaks.length || peaks.length >= MAX_PEAKS)
        throw new AppError('PROBE_FAILED', '파형 데이터를 만들지 못했습니다.');
      job.waveform = { peaks, bucketSeconds: samples / track.sampleRate, duration: track.duration };
    });
  }
  render(raw: AudioEditRequest, destination: string | null): AudioEditJob {
    const request = audioEditSchema.parse(raw),
      { source, track } = this.entry(request.sourceId, request.trackIndex);
    if (request.range.end > track.duration + 0.0001)
      throw new AppError('INVALID_REQUEST', '구간이 원본 길이를 벗어났습니다.');
    if (
      destination &&
      (!path.isAbsolute(destination) ||
        path.extname(destination).toLowerCase() !== '.wav' ||
        fs.existsSync(destination) ||
        isSamePath(destination, source.file))
    )
      throw new AppError(
        'OUTPUT_PATH_CONFLICT',
        '기존 파일을 덮어쓰지 않습니다. 새 WAV 파일 이름을 선택하세요.',
      );
    const range = {
      ...request.range,
      end: destination ? request.range.end : Math.min(request.range.end, request.range.start + 120),
    };
    return this.start(source, destination ? 'export' : 'preview', async (job, signal, check) => {
      const tools = this.deps.tools();
      if (this.encoderPath !== tools.ffmpeg) {
        const encoders = await this.deps.proc.run(tools.ffmpeg, ['-hide_banner', '-encoders'], {
          captureStdout: true,
          signal,
          timeoutMs: 10000,
        });
        this.checkResult(encoders);
        if (!/\bpcm_s16le\b/.test(encoders.stdout))
          throw new AppError('UNSUPPORTED_INPUT', 'WAV PCM16 인코더가 없습니다.');
        this.encoderPath = tools.ffmpeg;
      }
      await check();
      for (const file of [...this.previews]) {
        try {
          fs.unlinkSync(file);
          this.previews.delete(file);
        } catch {
          /* Playing streams may briefly keep a file open. */
        }
      }
      if (!destination && this.previews.size >= 3)
        throw new AppError('INVALID_STATE', '미리 듣기를 멈춘 뒤 다시 시도하세요.');
      const duration = range.end - range.start;
      if (!destination) await fs.promises.mkdir(this.cacheDir, { recursive: true });
      await check();
      const folder = destination ? path.dirname(destination) : this.cacheDir;
      assertDiskSpace(folder, duration * request.sampleRate * request.channels * 2 + 4096);
      const output = destination ?? path.join(this.cacheDir, `ae-${randomUUID()}.wav`);
      const temp = tempOutputPath(folder, 'audio-edit', job.id, 'wav');
      try {
        const result = await this.deps.proc.run(
          tools.ffmpeg,
          [
            '-n',
            '-hide_banner',
            '-loglevel',
            'error',
            '-nostdin',
            '-protocol_whitelist',
            'file,pipe',
            '-i',
            source.file,
            '-map',
            `0:${request.trackIndex}`,
            '-vn',
            '-sn',
            '-dn',
            '-af',
            audioEditFilter({ ...request, range }),
            '-ar',
            String(request.sampleRate),
            '-ac',
            String(request.channels),
            '-c:a',
            'pcm_s16le',
            '-rf64',
            'auto',
            '-progress',
            'pipe:1',
            '-nostats',
            temp,
          ],
          {
            signal,
            timeoutMs: 1800000,
            stallTimeoutMs: 60000,
            onProgress: (progress) => {
              if (!signal.aborted)
                job.progress = Math.min(0.95, (progress.outTimeSec ?? 0) / duration);
            },
          },
        );
        this.checkResult(result);
        await check();
        const tracks = await this.probe(temp, signal);
        await check();
        const encoded = tracks[0];
        if (
          !encoded ||
          encoded.codec !== 'pcm_s16le' ||
          encoded.sampleRate !== request.sampleRate ||
          encoded.channels !== request.channels ||
          Math.abs(encoded.duration - duration) > 0.08
        )
          throw new AppError('ENCODE_FAILED', 'WAV 출력의 길이·형식 검증에 실패했습니다.');
        await finalizeFile(temp, output);
        try {
          await check();
        } catch (error) {
          await fs.promises.unlink(output).catch(() => {});
          throw error;
        }
        if (destination) job.outputPath = output;
        else {
          this.previews.add(output);
          job.preview = {
            url: this.deps.tokens.issue(PRIVATE_PREFIX + source.value.id, output, 'audio/wav'),
            range,
          };
        }
      } finally {
        removeAppTempFile(temp);
      }
    });
  }
  private start(
    source: SourceEntry,
    kind: AudioEditJob['kind'],
    action: (job: AudioEditJob, signal: AbortSignal, check: () => Promise<void>) => Promise<void>,
  ): AudioEditJob {
    this.access();
    if (this.controller)
      throw new AppError('INVALID_STATE', '진행 중인 오디오 작업을 먼저 취소하세요.');
    const controller = new AbortController(),
      epoch = this.generation,
      version = this.deps.accessVersion?.();
    this.controller = controller;
    const job: AudioEditJob = {
      id: randomUUID(),
      sourceId: source.value.id,
      kind,
      state: 'running',
      progress: 0,
      error: null,
    };
    this.job = job;
    const check = async (): Promise<void> => {
      this.access();
      if (
        isAborted(controller.signal) ||
        epoch !== this.generation ||
        this.source !== source ||
        version !== this.deps.accessVersion?.()
      )
        throw new AppError('CANCELLED');
      const [stat, canonical] = await Promise.all([
        fs.promises.stat(source.file),
        fs.promises.realpath(source.file),
      ]);
      this.access();
      if (
        isAborted(controller.signal) ||
        epoch !== this.generation ||
        this.source !== source ||
        version !== this.deps.accessVersion?.()
      )
        throw new AppError('CANCELLED');
      if (
        stat.size !== source.sizeBytes ||
        Math.floor(stat.mtimeMs) !== Math.floor(source.mtimeMs) ||
        canonical !== source.file
      )
        throw new AppError('INPUT_CHANGED');
    };
    void this.track(
      (async () => {
        try {
          await check();
          await action(job, controller.signal, check);
          job.state = 'done';
          job.progress = 1;
        } catch (error) {
          job.state =
            isAborted(controller.signal) || epoch !== this.generation ? 'cancelled' : 'failed';
          job.error =
            job.state === 'cancelled'
              ? '작업을 취소했습니다.'
              : (AppError.from(error).detail ?? '오디오 작업에 실패했습니다.');
        } finally {
          if (this.controller === controller) this.controller = null;
        }
      })(),
    );
    return structuredClone(job);
  }
  async shutdown(): Promise<void> {
    this.closing = true;
    this.clear();
    while (this.pending.size) await Promise.allSettled([...this.pending]);
    for (const file of this.previews) {
      try {
        fs.unlinkSync(file);
      } catch {
        /* Retry next startup. */
      }
    }
  }
}
