import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AudioEditorService } from '../../src/main/services/audio/AudioEditorService';
import { FFmpegProcessService } from '../../src/main/services/FFmpegProcessService';
import { Logger } from '../../src/main/platform/logger';
import {
  MediaTokenRegistry,
  tokenFromUrl,
} from '../../src/main/services/library/MediaTokenRegistry';
import {
  audioEditSchema,
  type AudioEditJob,
  type AudioEditRequest,
} from '../../src/shared/audioEditor';

const ffmpeg = process.env.FFMPEG_PATH ?? path.resolve('resources/binaries/win32-x64/ffmpeg.exe');
const ffprobe = process.env.FFPROBE_PATH ?? path.join(path.dirname(ffmpeg), 'ffprobe.exe');
let root: string,
  service: AudioEditorService,
  proc: FFmpegProcessService,
  tokens: MediaTokenRegistry;
let allowed = true,
  epoch = 0;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'audio-editor-'));
  proc = new FFmpegProcessService(new Logger(root));
  tokens = new MediaTokenRegistry();
  allowed = true;
  epoch = 0;
  service = new AudioEditorService({
    proc,
    tokens,
    tools: () => ({ ffmpeg, ffprobe, version: 'test' }),
    tempRoot: root,
    canAccess: () => allowed,
    accessVersion: () => epoch,
  });
});
afterEach(async () => {
  await service.shutdown();
  expect(proc.liveCount).toBe(0);
  fs.rmSync(root, { recursive: true, force: true });
});
function fixture(
  name = 'original.wav',
  seconds = 4,
  rate = 48000,
  channels = 1,
  codec = 'pcm_s16le',
) {
  const file = path.join(root, name);
  execFileSync(
    ffmpeg,
    [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=440:sample_rate=${rate}:duration=${seconds}`,
      '-ac',
      String(channels),
      '-c:a',
      codec,
      file,
    ],
    { windowsHide: true },
  );
  return file;
}
async function done(job: AudioEditJob) {
  for (let i = 0; i < 1000; i++) {
    const value = service.status(job.id);
    if (value.state !== 'running') return value;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw Error('job timeout');
}
const hash = (file: string) =>
  crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function pcm(file: string) {
  return execFileSync(
    ffmpeg,
    ['-v', 'error', '-i', file, '-f', 'f32le', '-acodec', 'pcm_f32le', '-'],
    { windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
  );
}
function rms(buffer: Buffer) {
  let n = 0;
  for (let i = 0; i < buffer.length; i += 4) n += buffer.readFloatLE(i) ** 2;
  return Math.sqrt(n / (buffer.length / 4));
}
it('decodes actual peaks, trims precisely, applies gain and preserves source SHA-256', async () => {
  const file = fixture(),
    original = hash(file),
    source = await service.open(file, () => {});
  expect(source.tracks[0]).toMatchObject({
    codec: 'pcm_s16le',
    sampleRate: 48000,
    channels: 1,
    bitDepth: 16,
  });
  expect(JSON.stringify(source)).not.toContain(root);
  const wave = await done(service.waveform(source.id, 0));
  expect(wave.state, wave.error ?? '').toBe('done');
  expect(wave.waveform!.peaks.length).toBeLessThanOrEqual(16384);
  expect(Math.max(...wave.waveform!.peaks)).toBeCloseTo(0.125, 2);
  const request: AudioEditRequest = {
    sourceId: source.id,
    trackIndex: 0,
    range: { start: 1, end: 3 },
    gainDb: -6,
    sampleRate: 48000,
    channels: 1,
  };
  const output = path.join(root, 'cut.wav'),
    result = await done(service.render(request, output));
  expect(result.state, result.error ?? '').toBe('done');
  const samples = pcm(output);
  expect(samples.length / 4 / 48000).toBeCloseTo(2, 4);
  expect(rms(samples) / rms(pcm(file))).toBeCloseTo(10 ** (-6 / 20), 3);
  const preview = await done(service.render(request, null));
  expect(preview.state, preview.error ?? '').toBe('done');
  expect(pcm(tokens.resolve(tokenFromUrl(preview.preview!.url)!)!.path)).toEqual(samples);
  expect(() => service.render(request, file)).toThrow();
  expect(() => service.render(request, output)).toThrow();
  expect(hash(file)).toBe(original);
}, 30000);
it('supports stereo 44.1kHz 24bit, bounded long waveform and 120-second preview', async () => {
  const file = fixture('long.wav', 125, 44100, 2, 'pcm_s24le'),
    source = await service.open(file, () => {});
  expect(source.tracks[0]).toMatchObject({ sampleRate: 44100, channels: 2, bitDepth: 24 });
  const wave = await done(service.waveform(source.id, 0));
  expect(wave.state, wave.error ?? '').toBe('done');
  expect(wave.waveform!.peaks.length).toBeLessThanOrEqual(12001);
  expect(JSON.stringify(wave.waveform).length).toBeLessThan(400000);
  const result = await done(
    service.render(
      {
        sourceId: source.id,
        trackIndex: 0,
        range: { start: 0, end: 125 },
        gainDb: 0,
        sampleRate: 44100,
        channels: 2,
      },
      null,
    ),
  );
  expect(result.state, result.error ?? '').toBe('done');
  expect(result.preview!.range.end).toBe(120);
}, 30000);
it('cancels jobs, discards replaced sources and revokes private preview on lock', async () => {
  const file = fixture(),
    source = await service.open(file, () => {});
  const job = service.waveform(source.id, 0);
  service.cancel();
  expect((await done(job)).state).toBe('cancelled');
  const request: AudioEditRequest = {
    sourceId: source.id,
    trackIndex: 0,
    range: { start: 0, end: 2 },
    gainDb: 0,
    sampleRate: 48000,
    channels: 1,
  };
  const preview = await done(service.render(request, null));
  expect(preview.state).toBe('done');
  const token = tokenFromUrl(preview.preview!.url)!;
  allowed = false;
  epoch++;
  service.clear();
  expect(tokens.resolve(token)).toBeNull();
  expect(() => service.status(preview.id)).toThrow();
  allowed = true;
  await service.open(file, () => {});
  expect(() => service.render(request, null)).toThrow();
  const [a, b] = await Promise.allSettled([
    service.open(file, () => {}),
    service.open(file, () => {}),
  ]);
  expect(a.status).toBe('rejected');
  expect(b.status).toBe('fulfilled');
}, 30000);
it('rejects invalid settings, unreadable files and changed sources without final output', async () => {
  const file = fixture(),
    source = await service.open(file, () => {});
  const request = {
    sourceId: source.id,
    trackIndex: 0,
    range: { start: 0, end: 2 },
    gainDb: 0,
    sampleRate: 48000,
    channels: 1,
  } as const;
  expect(audioEditSchema.safeParse({ ...request, args: ['-y'] }).success).toBe(false);
  expect(audioEditSchema.safeParse({ ...request, range: { start: 3, end: 2 } }).success).toBe(
    false,
  );
  expect(() => service.render({ ...request, trackIndex: 42 }, null)).toThrow();
  fs.appendFileSync(file, 'changed');
  expect((await done(service.render(request, path.join(root, 'no.wav')))).state).toBe('failed');
  expect(fs.existsSync(path.join(root, 'no.wav'))).toBe(false);
  const broken = path.join(root, 'broken.mp3');
  fs.writeFileSync(broken, 'not audio');
  await expect(service.open(broken, () => {})).rejects.toThrow();
}, 30000);
it('opens a video with multiple audio streams and exports the selected stream', async () => {
  const file = path.join(root, 'tracks.mkv');
  execFileSync(
    ffmpeg,
    [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=size=32x32:duration=3',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=3',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=880:duration=3',
      '-map',
      '0:v',
      '-map',
      '1:a',
      '-map',
      '2:a',
      '-c:v',
      'mpeg4',
      '-c:a',
      'pcm_s16le',
      file,
    ],
    { windowsHide: true },
  );
  const source = await service.open(file, () => {});
  expect(source.tracks.map((v) => v.index)).toEqual([1, 2]);
  const result = await done(
    service.render(
      {
        sourceId: source.id,
        trackIndex: 2,
        range: { start: 0.5, end: 1.5 },
        gainDb: 0,
        sampleRate: 48000,
        channels: 1,
      },
      path.join(root, 'track.wav'),
    ),
  );
  expect(result.state, result.error ?? '').toBe('done');
  const data = pcm(result.outputPath!);
  let crossings = 0;
  for (let i = 4; i < data.length; i += 4)
    if (data.readFloatLE(i - 4) <= 0 && data.readFloatLE(i) > 0) crossings++;
  expect(crossings).toBeGreaterThan(875);
  expect(crossings).toBeLessThan(885);
}, 30000);

it('recreates preview storage after startup recovery clears temporary directories', async () => {
  const file = fixture(),
    source = await service.open(file, () => {});
  fs.rmSync(path.join(root, 'audio-editor'), { recursive: true });
  const result = await done(
    service.render(
      {
        sourceId: source.id,
        trackIndex: 0,
        range: { start: 0, end: 1 },
        gainDb: 0,
        sampleRate: 48000,
        channels: 1,
      },
      null,
    ),
  );
  expect(result.state, result.error ?? '').toBe('done');
  const token = tokenFromUrl(result.preview?.url ?? '');
  expect(token).not.toBeNull();
  expect(fs.existsSync(tokens.resolve(token ?? '')?.path ?? '')).toBe(true);
}, 30000);
it('bounds waveform summary for one hour without collecting full PCM', async () => {
  const file = path.join(root, 'hour.flac');
  execFileSync(
    ffmpeg,
    [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=8000:cl=mono',
      '-t',
      '3600',
      '-c:a',
      'flac',
      file,
    ],
    { windowsHide: true },
  );
  const source = await service.open(file, () => {});
  const result = await done(service.waveform(source.id, 0));
  expect(result.state, result.error ?? '').toBe('done');
  expect(result.waveform?.peaks.length).toBeLessThanOrEqual(12001);
  expect(result.waveform?.peaks.every((v) => v === 0)).toBe(true);
  expect(JSON.stringify(result.waveform).length).toBeLessThan(400000);
}, 30000);

it('removes incomplete export after cancellation while FFmpeg is producing output', async () => {
  const file = fixture(),
    source = await service.open(file, () => {}),
    output = path.join(root, 'cancelled.wav');
  const run = proc.run.bind(proc);
  const spy = vi.spyOn(proc, 'run').mockImplementation((exe, args, options = {}) =>
    run(exe, args, {
      ...options,
      onProgress: options.onProgress
        ? (value) => {
            options.onProgress?.(value);
            service.cancel();
          }
        : undefined,
    }),
  );
  try {
    const result = await done(
      service.render(
        {
          sourceId: source.id,
          trackIndex: 0,
          range: { start: 0, end: 4 },
          gainDb: 0,
          sampleRate: 48000,
          channels: 1,
        },
        output,
      ),
    );
    expect(result.state).toBe('cancelled');
    expect(fs.existsSync(output)).toBe(false);
    expect(fs.readdirSync(root).some((name) => name.includes('.vslim-tmp-'))).toBe(false);
  } finally {
    spy.mockRestore();
  }
}, 30000);
