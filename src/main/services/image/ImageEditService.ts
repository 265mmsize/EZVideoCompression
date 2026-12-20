import { annotationsSchema } from '../../../shared/imageAnnotations';
import type { AnnotationRender } from './AnnotationRenderer';
/**
 * 이미지 편집: 자르기·회전·뒤집기·미세 회전·크기 조정·화질 보정을 FFmpeg 필터 체인으로 적용한다.
 *
 * 원칙
 * - 원본은 읽기만 한다. 결과는 임시 파일(.vslim-tmp-)에 만들고 ffprobe 로 확인한 뒤 새 이름으로 확정한다.
 *   이름이 겹치면 " (2)" 번호를 붙이고 절대 덮어쓰지 않는다.
 * - 미리보기는 축소본(JPEG)이며 저장 결과와 같은 필터 체인을 쓴다. 저장 결과 해상도는 계산값으로 함께 돌려준다.
 * - "화질 보정"은 선명화·노이즈 제거·밝기/대비/채도/감마·자동 레벨뿐이다. AI 복원이 아니며 없는 세부 정보를 만들지 않는다.
 * - EXIF 등 메타데이터는 FFmpeg 의 이미지 출력이 보존하지 않는다. 결과 notes 에 명시한다.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ImageEditOps,
  ImageExportFormat,
  ImageExportRequest,
  ImageExportResult,
  ImageInfo,
  ImagePreview,
} from '../../../shared/types/domain';
import { AppError } from '../AppError';
import type { FFmpegProcessService } from '../FFmpegProcessService';
import {
  finalizeFile,
  removeAppTempFile,
  resolveFinalPath,
  tempOutputPath,
} from '../FileFinalizeService';
import type { ToolPaths } from '../JobRunner';
import type { MediaProbeService } from '../MediaProbeService';
import type { MediaTokenRegistry } from '../library/MediaTokenRegistry';
import type { ThumbnailService } from '../library/ThumbnailService';
import type { Logger } from '../../platform/logger';

export const DEFAULT_OPS: ImageEditOps = {
  crop: null,
  rotate: 0,
  flipH: false,
  flipV: false,
  angle: 0,
  fillColor: '#ffffff',
  resize: null,
  enhance: {
    sharpen: 0,
    denoise: 0,
    brightness: 0,
    contrast: 1,
    saturation: 1,
    gamma: 1,
    autoLevel: false,
  },
};

/** 브라우저(Chromium)가 직접 표시할 수 있는 이미지 코덱 */
const BROWSER_IMAGE_CODECS = ['mjpeg', 'png', 'webp', 'gif', 'bmp', 'av1'];
const ALPHA_PIX_FMTS = /a$|^ya|argb|abgr|rgba|bgra|gbrap|yuva|pal8/;
const PREVIEW_KEEP = 40;
const CALL_TIMEOUT_MS = 120_000;

export interface SizeWH {
  width: number;
  height: number;
}

/** 편집 후 결과 해상도 (저장 시 실제 해상도와 같아야 한다. 검증에 쓴다) */
export function predictOutputSize(src: SizeWH, ops: ImageEditOps): SizeWH {
  let w = src.width;
  let h = src.height;
  if (ops.crop) {
    const c = clampCrop(ops.crop, src);
    w = c.width;
    h = c.height;
  }
  if (ops.rotate === 90 || ops.rotate === 270) [w, h] = [h, w];
  if (ops.angle !== 0) {
    const a = (Math.abs(ops.angle) * Math.PI) / 180;
    // rotw/roth 와 같은 계산. FFmpeg rotate 필터는 식 결과에 0.5 를 더해 정수로 자른다 (반올림).
    const rw = Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a));
    const rh = Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a));
    w = Math.floor(rw + 0.5);
    h = Math.floor(rh + 0.5);
  }
  if (ops.resize) {
    w = ops.resize.width;
    h = ops.resize.height;
  }
  return { width: Math.max(1, w), height: Math.max(1, h) };
}

/** 자르기 영역을 원본 안으로 맞춘다 (화면에서 넘긴 값이 경계를 살짝 넘을 수 있다) */
export function clampCrop(crop: ImageEditOps['crop'] & object, src: SizeWH): ImageCropLike {
  const x = Math.min(Math.max(0, Math.round(crop.x)), src.width - 1);
  const y = Math.min(Math.max(0, Math.round(crop.y)), src.height - 1);
  const width = Math.max(1, Math.min(Math.round(crop.width), src.width - x));
  const height = Math.max(1, Math.min(Math.round(crop.height), src.height - y));
  return { x, y, width, height };
}

interface ImageCropLike {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 편집 연산이 모두 기본값인지 (원본과 같은 결과) */
export function isIdentity(ops: ImageEditOps): boolean {
  const e = ops.enhance;
  return (
    !ops.annotations?.length &&
    ops.crop === null &&
    ops.rotate === 0 &&
    !ops.flipH &&
    !ops.flipV &&
    ops.angle === 0 &&
    ops.resize === null &&
    e.sharpen === 0 &&
    e.denoise === 0 &&
    e.brightness === 0 &&
    e.contrast === 1 &&
    e.saturation === 1 &&
    e.gamma === 1 &&
    !e.autoLevel
  );
}

/**
 * FFmpeg -vf 필터 체인. 순수 함수.
 * 순서: crop → transpose/flip → rotate(미세) → scale → 자동 레벨 → eq → hqdn3d → unsharp
 */
export function buildImageFilterChain(src: SizeWH, ops: ImageEditOps): string[] {
  const f: string[] = [];
  if (ops.crop) {
    const c = clampCrop(ops.crop, src);
    f.push(`crop=${String(c.width)}:${String(c.height)}:${String(c.x)}:${String(c.y)}`);
  }
  // transpose=1: 시계 방향 90°, transpose=2: 반시계 90°
  if (ops.rotate === 90) f.push('transpose=1');
  else if (ops.rotate === 270) f.push('transpose=2');
  else if (ops.rotate === 180) f.push('transpose=1', 'transpose=1');
  if (ops.flipH) f.push('hflip');
  if (ops.flipV) f.push('vflip');
  if (ops.angle !== 0) {
    const rad = ((ops.angle * Math.PI) / 180).toFixed(6);
    // ow/oh 를 회전된 전체가 들어가는 크기로 키우고 빈 곳은 fillColor 로 채운다
    f.push(`rotate=${rad}:ow=rotw(${rad}):oh=roth(${rad}):c=${ffColor(ops.fillColor)}`);
  }
  if (ops.resize) {
    f.push(
      `scale=${String(ops.resize.width)}:${String(ops.resize.height)}:flags=${ops.resize.filter}`,
    );
  }
  const e = ops.enhance;
  if (e.autoLevel) f.push('normalize=smoothing=0');
  if (e.brightness !== 0 || e.contrast !== 1 || e.saturation !== 1 || e.gamma !== 1) {
    f.push(
      `eq=brightness=${e.brightness.toFixed(3)}:contrast=${e.contrast.toFixed(3)}:saturation=${e.saturation.toFixed(3)}:gamma=${e.gamma.toFixed(3)}`,
    );
  }
  if (e.denoise > 0) {
    const s = e.denoise.toFixed(2);
    f.push(`hqdn3d=${s}:${s}:0:0`);
  }
  if (e.sharpen > 0) f.push(`unsharp=5:5:${e.sharpen.toFixed(2)}:5:5:0`);
  return f;
}

/** '#rrggbb' → FFmpeg 색 표기 '0xRRGGBB' */
export function ffColor(hex: string): string {
  return `0x${hex.slice(1).toUpperCase()}`;
}

export type ConcreteFormat = Exclude<ImageExportFormat, 'keep'>;

/** 'keep' 을 원본 코덱에 맞는 실제 형식으로 바꾼다. 알 수 없는 형식(TIFF, BMP 등)은 PNG 로 저장한다 */
export function resolveFormat(format: ImageExportFormat, sourceCodec: string): ConcreteFormat {
  if (format !== 'keep') return format;
  if (sourceCodec === 'mjpeg') return 'jpeg';
  if (sourceCodec === 'webp') return 'webp';
  return 'png';
}

export const FORMAT_EXT: Readonly<Record<ConcreteFormat, string>> = {
  jpeg: 'jpg',
  png: 'png',
  webp: 'webp',
  bmp: 'bmp',
  gif: 'gif',
};

/** 저장 형식별 인코더 인자. JPEG 는 90 이상이면 4:4:4 로 색 해상도를 유지한다. */
export function formatArgs(format: ConcreteFormat, quality: number, hasAlpha: boolean): string[] {
  const q = Math.min(100, Math.max(1, Math.round(quality)));
  switch (format) {
    case 'jpeg': {
      // mjpeg 의 -q:v 는 2(최고)~31(최저). 100 → 2, 1 → 31 로 선형 변환
      const qv = Math.round(31 - ((q - 1) / 99) * 29);
      return ['-c:v', 'mjpeg', '-q:v', String(qv), '-pix_fmt', q >= 90 ? 'yuvj444p' : 'yuvj420p'];
    }
    case 'bmp':
      return ['-c:v', 'bmp', '-pix_fmt', 'bgr24'];
    case 'gif':
      return ['-c:v', 'gif', '-pix_fmt', 'rgb8'];
    case 'png':
      return ['-c:v', 'png', '-pix_fmt', hasAlpha ? 'rgba' : 'rgb24', '-compression_level', '6'];
    case 'webp':
      return [
        '-c:v',
        'libwebp',
        '-quality',
        String(q),
        '-compression_level',
        '4',
        '-pix_fmt',
        hasAlpha ? 'yuva420p' : 'yuv420p',
      ];
  }
}

export interface ImageEditDeps {
  renderAnnotations?: AnnotationRender;
  canAccess?: () => boolean;
  accessVersion?: () => number;
  proc: FFmpegProcessService;
  probe: MediaProbeService;
  tools: () => ToolPaths;
  tokens: MediaTokenRegistry;
  thumbs: ThumbnailService;
  /** 미리보기 파일 디렉터리 (userData/edit-previews) */
  previewDir: string;
  logger: Logger;
  /** 결과를 라이브러리에 반영 (등록 폴더 밖이면 null) */
  indexFile: (filePath: string) => Promise<string | null>;
}

export class ImageEditService {
  /** 경로별 진행 중인 미리보기. 새 요청이 오면 이전 것을 중단한다 */
  private readonly inflight = new Map<string, AbortController>();

  constructor(private readonly deps: ImageEditDeps) {
    fs.mkdirSync(deps.previewDir, { recursive: true });
  }

  /** 원본의 한 픽셀 RGB. 미리보기 캔버스는 교차 출처라 읽을 수 없으므로 FFmpeg 로 한 픽셀만 꺼낸다. */
  async pixel(
    filePath: string,
    x: number,
    y: number,
  ): Promise<{ r: number; g: number; b: number }> {
    // FFmpeg 의 crop 은 범위를 넘으면 가장자리로 옮겨 버리므로, 크기를 먼저 확인한다
    const info = await this.deps.probe.probe(filePath);
    const v = info.streams.find((st) => st.kind === 'video' && !st.isAttachedPic);
    if (!v || v.width === null || v.height === null)
      throw new AppError('IMAGE_EDIT_FAILED', '이미지 크기를 알 수 없습니다');
    if (x < 0 || y < 0 || x >= v.width || y >= v.height) {
      throw new AppError('INVALID_REQUEST', '좌표가 이미지 밖입니다');
    }
    const out = path.join(this.deps.previewDir, `pixel-${randomUUID()}.raw`);
    const tools = this.deps.tools();
    try {
      const res = await this.deps.proc.run(
        tools.ffmpeg,
        [
          ...COMMON_IN,
          '-i',
          filePath,
          '-map',
          '0:v:0',
          '-vf',
          `crop=1:1:${String(x)}:${String(y)}`,
          '-frames:v',
          '1',
          '-pix_fmt',
          'rgb24',
          '-f',
          'rawvideo',
          out,
        ],
        { timeoutMs: CALL_TIMEOUT_MS },
      );
      if (res.exitCode !== 0 || !fs.existsSync(out)) {
        throw new AppError(
          'IMAGE_EDIT_FAILED',
          '픽셀을 읽지 못했습니다 (좌표가 이미지 밖일 수 있습니다)',
        );
      }
      const buf = fs.readFileSync(out);
      if (buf.length < 3) throw new AppError('IMAGE_EDIT_FAILED', '픽셀 데이터가 없습니다');
      return { r: buf[0] ?? 0, g: buf[1] ?? 0, b: buf[2] ?? 0 };
    } finally {
      fs.rmSync(out, { force: true });
    }
  }

  async open(filePath: string): Promise<ImageInfo> {
    const request = this.requestLease();
    request();
    const probe = await this.deps.probe.probe(filePath);
    request();
    const v = probe.streams.find((s) => s.kind === 'video');
    if (!v || v.width === null || v.height === null) {
      throw new AppError('UNSUPPORTED_INPUT', '이미지 스트림을 찾을 수 없습니다');
    }
    const pixFmt = v.pixFmt;
    const hasAlpha = pixFmt !== null && ALPHA_PIX_FMTS.test(pixFmt);
    const direct = BROWSER_IMAGE_CODECS.includes(v.codecName);
    const key = `edit:src:${probe.path}`;
    let url: string;
    if (direct) {
      url = this.deps.tokens.issue(key, probe.path, mimeOf(v.codecName));
    } else {
      const file = await this.deps.thumbs.fullImage({
        path: probe.path,
        kind: 'image',
        sizeBytes: probe.sizeBytes,
        mtimeMs: probe.mtimeMs,
        durationSec: null,
      });
      request();
      url = this.deps.tokens.issue(key, file, 'image/jpeg');
    }
    return {
      path: probe.path,
      fileName: probe.fileName,
      width: v.width,
      height: v.height,
      sizeBytes: probe.sizeBytes,
      mtimeMs: probe.mtimeMs,
      codec: v.codecName,
      pixFmt,
      hasAlpha,
      url,
      converted: !direct,
    };
  }

  private generation = 0;
  private readonly exports = new Set<AbortController>();
  cancel(): void {
    this.generation++;
    for (const c of this.inflight.values()) c.abort();
    for (const c of this.exports) c.abort();
  }
  private requestLease(signal?: AbortSignal): () => void {
    const version = this.deps.accessVersion?.(),
      generation = this.generation;
    return () => {
      if (signal?.aborted || generation !== this.generation) throw new AppError('CANCELLED');
      if (this.deps.canAccess?.() === false || version !== this.deps.accessVersion?.())
        throw new AppError('AUTH_REQUIRED');
    };
  }
  private lease(info: ImageInfo, signal: AbortSignal): () => void {
    const version = this.deps.accessVersion?.(),
      generation = this.generation;
    return () => {
      if (signal.aborted || generation !== this.generation) throw new AppError('CANCELLED');
      if (
        this.deps.canAccess &&
        (!this.deps.canAccess() || version !== this.deps.accessVersion?.())
      )
        throw new AppError('AUTH_REQUIRED');
      const now = fs.statSync(info.path);
      if (now.size !== info.sizeBytes || Math.floor(now.mtimeMs) !== Math.floor(info.mtimeMs))
        throw new AppError('INPUT_CHANGED');
    };
  }
  private async annotatedSource(
    info: ImageInfo,
    ops: ImageEditOps,
    signal: AbortSignal,
    check: () => void,
  ): Promise<{ path: string; dispose: () => void }> {
    const annotations = annotationsSchema.parse(ops.annotations ?? []);
    if (!annotations.length) return { path: info.path, dispose: () => {} };
    const mosaicPixels = annotations
      .filter((a) => a.kind === 'mosaic')
      .reduce((n, a) => n + a.width * a.height * info.width * info.height, 0);
    if (info.width * info.height > 32_000_000 || mosaicPixels > 128_000_000)
      throw new AppError('INVALID_REQUEST', '주석 이미지 또는 모자이크 처리 범위가 너무 큽니다.');
    if (!this.deps.renderAnnotations)
      throw new AppError('UNSUPPORTED_INPUT', '주석 렌더러가 없습니다.');
    const id = randomUUID(),
      base = path.join(this.deps.previewDir, id + '.vslim-tmp-source.png'),
      out = path.join(this.deps.previewDir, id + '.vslim-tmp-annotation.png');
    const dispose = () => {
      removeAppTempFile(base);
      removeAppTempFile(out);
    };
    try {
      check();
      const result = await this.deps.proc.run(
        this.deps.tools().ffmpeg,
        [
          ...COMMON_IN,
          '-protocol_whitelist',
          'file,pipe',
          '-i',
          info.path,
          '-frames:v',
          '1',
          '-c:v',
          'png',
          '-pix_fmt',
          'rgba',
          '-update',
          '1',
          base,
        ],
        { signal, timeoutMs: CALL_TIMEOUT_MS },
      );
      check();
      if (result.exitCode !== 0) throw new AppError('IMAGE_EDIT_FAILED');
      await this.deps.renderAnnotations(
        base,
        out,
        annotations,
        info.width,
        info.height,
        info.width,
        signal,
      );
      check();
      return { path: out, dispose };
    } catch (error) {
      dispose();
      throw error;
    }
  }
  /** Annotations are painted on source pixels before geometry, so crop/rotation affects them too. */
  async preview(filePath: string, ops: ImageEditOps, maxWidth: number): Promise<ImagePreview> {
    const request = this.requestLease();
    request();
    const info = await this.open(filePath);
    request();
    const src = { width: info.width, height: info.height },
      full = predictOutputSize(src, ops),
      scale = Math.min(1, maxWidth / full.width),
      pw = Math.max(1, Math.round(full.width * scale)),
      ph = Math.max(1, Math.round(full.height * scale));
    this.inflight.get(filePath)?.abort();
    const controller = new AbortController();
    this.inflight.set(filePath, controller);
    const check = this.lease(info, controller.signal);
    const out = path.join(this.deps.previewDir, randomUUID() + '.png');
    let source: { path: string; dispose: () => void } | null = null;
    try {
      source = await this.annotatedSource(info, ops, controller.signal, check);
      const filters = [...buildImageFilterChain(src, ops), `scale=${pw}:${ph}`];
      const result = await this.deps.proc.run(
        this.deps.tools().ffmpeg,
        [
          ...COMMON_IN,
          '-protocol_whitelist',
          'file,pipe',
          '-i',
          source.path,
          '-frames:v',
          '1',
          '-vf',
          filters.join(','),
          '-c:v',
          'png',
          '-pix_fmt',
          'rgba',
          '-update',
          '1',
          out,
        ],
        { signal: controller.signal, timeoutMs: CALL_TIMEOUT_MS },
      );
      check();
      if (result.exitCode !== 0 || !fs.existsSync(out)) throw new AppError('IMAGE_EDIT_FAILED');
      this.trimPreviews();
      return {
        url: this.deps.tokens.issue('edit:preview:' + path.basename(out), out, 'image/png'),
        width: full.width,
        height: full.height,
        previewWidth: pw,
        previewHeight: ph,
      };
    } catch (error) {
      fs.rmSync(out, { force: true });
      throw error;
    } finally {
      source?.dispose();
      if (this.inflight.get(filePath) === controller) this.inflight.delete(filePath);
    }
  }
  async exportImage(
    req: ImageExportRequest,
    internal?: { signal?: AbortSignal; index?: boolean },
  ): Promise<ImageExportResult> {
    const request = this.requestLease(internal?.signal);
    request();
    const info = await this.open(req.path);
    request();
    const expected = predictOutputSize(info, req.ops),
      format = resolveFormat(req.format, info.codec),
      ext = FORMAT_EXT[format];
    const dir =
        req.target.kind === 'suffix' ? path.dirname(req.path) : path.dirname(req.target.path),
      name =
        req.target.kind === 'suffix'
          ? path.parse(req.path).name + req.target.suffix
          : path.parse(req.target.path).name;
    if (!fs.existsSync(dir))
      throw new AppError('INVALID_REQUEST', '저장할 폴더를 찾을 수 없습니다.');
    const temp = tempOutputPath(dir, name, randomUUID(), ext),
      controller = new AbortController(),
      check = this.lease(info, controller.signal);
    const abort = () => controller.abort();
    internal?.signal?.addEventListener('abort', abort, { once: true });
    if (internal?.signal?.aborted) controller.abort();
    this.exports.add(controller);
    let source: { path: string; dispose: () => void } | null = null;
    try {
      check();
      source = await this.annotatedSource(info, req.ops, controller.signal, check);
      const filters = buildImageFilterChain(info, req.ops),
        args = [
          ...COMMON_IN,
          '-protocol_whitelist',
          'file,pipe',
          '-i',
          source.path,
          '-frames:v',
          '1',
        ];
      if (filters.length) args.push('-vf', filters.join(','));
      args.push(
        ...formatArgs(format, req.quality, info.hasAlpha),
        '-update',
        '1',
        '-f',
        'image2',
        temp,
      );
      const result = await this.deps.proc.run(this.deps.tools().ffmpeg, args, {
        signal: controller.signal,
        timeoutMs: CALL_TIMEOUT_MS,
      });
      check();
      if (result.exitCode !== 0 || !fs.existsSync(temp))
        throw new AppError('IMAGE_EDIT_FAILED', result.stderrTail.slice(-3).join('\n'));
      const output = await this.deps.probe.probe(temp),
        stream = output.streams.find((s) => s.kind === 'video');
      check();
      if (stream?.width !== expected.width || stream.height !== expected.height)
        throw new AppError('VALIDATION_FAILED');
      const finalPath = resolveFinalPath(dir, name, ext, req.path);
      await finalizeFile(temp, finalPath);
      try {
        check();
      } catch (error) {
        await fs.promises.unlink(finalPath).catch(() => {});
        throw error;
      }
      let libraryItemId: string | null = null;
      try {
        if (internal?.index !== false) libraryItemId = await this.deps.indexFile(finalPath);
      } catch {
        /* Export remains valid if optional indexing fails. */
      }
      const notes = ['EXIF 등 원본 메타데이터는 결과에 복사되지 않습니다.'];
      if (info.hasAlpha && ['jpeg', 'bmp', 'gif'].includes(format))
        notes.push('이 출력 형식은 투명도(알파) 또는 색상 수에 제한이 있습니다.');
      return {
        outputPath: finalPath,
        width: expected.width,
        height: expected.height,
        sizeBytes: fs.statSync(finalPath).size,
        format,
        libraryItemId,
        notes,
      };
    } finally {
      source?.dispose();
      removeAppTempFile(temp);
      internal?.signal?.removeEventListener('abort', abort);
      this.exports.delete(controller);
    }
  }

  /** 미리보기 파일은 최근 것만 남긴다 */
  private trimPreviews(): void {
    try {
      const files = fs
        .readdirSync(this.deps.previewDir)
        .filter((n) => n.endsWith('.jpg') || n.endsWith('.png'))
        .map((n) => {
          const p = path.join(this.deps.previewDir, n);
          return { p, t: fs.statSync(p).mtimeMs };
        })
        .sort((a, b) => b.t - a.t);
      for (const f of files.slice(PREVIEW_KEEP)) fs.rmSync(f.p, { force: true });
    } catch {
      // 정리 실패는 무시한다 (다음 호출에서 다시 시도)
    }
  }

  clear(): void {
    this.cancel();
    for (const c of this.inflight.values()) c.abort();
    this.inflight.clear();
    fs.rmSync(this.deps.previewDir, { recursive: true, force: true });
    fs.mkdirSync(this.deps.previewDir, { recursive: true });
  }
}

const COMMON_IN = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y'];

function mimeOf(codec: string): string {
  switch (codec) {
    case 'mjpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'bmp':
      return 'image/bmp';
    case 'av1':
      return 'image/avif';
    default:
      return 'application/octet-stream';
  }
}
