import { annotationsSchema } from '../imageAnnotations';
import { audioEditSchema } from '../audioEditor';
import { onlineBrowserCommandSchema } from '../onlineBrowserSchema';
/**
 * IPC 요청 검증 스키마 (zod).
 *
 * 메인 프로세스는 렌더러가 보낸 모든 요청을 이 스키마로 검증한 뒤 처리한다.
 * 렌더러는 신뢰할 수 없는 영역이므로 타입 선언만으로는 충분하지 않다.
 */
import { z } from 'zod';
import { captureOptionsSchema, captureSettingsSchema } from '../capture';
import { plexConfigSchema, plexContextSchema, plexListSchema, plexItemSchema } from '../plex';
import { translatorConfigSchema, translateCaptionSchema, dualCaptionSchema } from '../translation';
import { onlineSubtitleConfigSchema, onlineSubtitleSearchSchema } from '../onlineSubtitles';
import { cinemaQuerySchema, movieInfoSchema } from '../cinema';
import { MAX_YOUTUBE_START_SEC } from '../youtube';
import {
  normalizeNasPath,
  validNasRelative,
  validNasManagedPath,
  validNasSegment,
  nasInternalName,
} from '../nas';
import {
  CANVAS_PRESETS,
  CUT_MODES,
  COMPRESSION_MODES,
  EDIT_PRESETS,
  IMAGE_EXPORT_FORMATS,
  TEXT_X,
  TEXT_Y,
  TRACK_CLIP_KINDS,
  TRACK_KINDS,
  TRANSITIONS,
  WATERMARK_POSITIONS,
  LIBRARY_SORTS,
  MEDIA_KINDS,
  MEDIA_LABELS,
  OUTPUT_CONTAINERS,
  PRESETS,
  RESIZE_FILTERS,
  VIDEO_CODECS,
} from '../types/domain';
import type { InvokeChannel } from '../contracts/ipc';

const absolutePath = z
  .string()
  .min(1)
  .max(4096)
  // 널 문자는 경로에 올 수 없고, 인자 주입에 악용될 수 있으므로 거부한다.
  .refine((p) => !p.includes('\0'), '경로에 널 문자가 포함될 수 없습니다');

const idSchema = z.string().regex(/^[0-9a-f-]{36}$/, '작업 ID 형식이 올바르지 않습니다');

export const jobSettingsSchema = z.object({
  mode: z.enum(COMPRESSION_MODES),
  preset: z.enum(PRESETS),
  container: z.enum(OUTPUT_CONTAINERS),
  codec: z.enum(VIDEO_CODECS),
  targetMiB: z.number().positive().max(1_000_000).nullable(),
  videoStreamIndex: z.number().int().min(0).max(1000).nullable(),
  crf: z.number().int().min(10).max(40).nullable(),
  externalSubtitles: z.boolean(),
});

export const appSettingsSchema = z.object({
  theme: z.enum(['system', 'light', 'dark']),
  ffmpegPath: absolutePath.nullable(),
  ffprobePath: absolutePath.nullable(),
  defaults: jobSettingsSchema,
  keepLargerResults: z.boolean(),
  fastUseHardware: z.boolean(),
  includeSubfoldersDefault: z.boolean(),
  youtubeEmbedEnabled: z.boolean(),
  outputFolderMode: z.enum(['same', 'custom']),
  customOutputDir: absolutePath.nullable(),
  outputSuffix: z
    .string()
    .min(1)
    .max(40)
    // 파일명에 쓸 수 없는 문자와 경로 구분자를 금지한다.
    .regex(/^[^\\/:*?"<>|\0]+$/, '접미사에 사용할 수 없는 문자가 있습니다'),
  cacheLimitMiB: z.number().int().min(100).max(1_000_000),
});

const mediaRefSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('item'), id: idSchema }),
  z.object({ kind: z.literal('job'), jobId: idSchema, side: z.enum(['input', 'output']) }),
  z.object({ kind: z.literal('preview'), id: idSchema }),
]);

const MAX_IMAGE_DIM = 16_384;
const pixel = z.number().int().min(0).max(MAX_IMAGE_DIM);
export const imageEditOpsSchema = z.object({
  annotations: annotationsSchema.optional(),
  crop: z
    .object({
      x: pixel,
      y: pixel,
      width: z.number().int().min(1).max(MAX_IMAGE_DIM),
      height: z.number().int().min(1).max(MAX_IMAGE_DIM),
    })
    .nullable(),
  rotate: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  flipH: z.boolean(),
  flipV: z.boolean(),
  angle: z.number().min(-45).max(45),
  fillColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, '색은 #rrggbb 형식이어야 합니다'),
  resize: z
    .object({
      width: z.number().int().min(1).max(MAX_IMAGE_DIM),
      height: z.number().int().min(1).max(MAX_IMAGE_DIM),
      filter: z.enum(RESIZE_FILTERS),
    })
    .nullable(),
  enhance: z.object({
    sharpen: z.number().min(0).max(2),
    denoise: z.number().min(0).max(10),
    brightness: z.number().min(-0.5).max(0.5),
    contrast: z.number().min(0.5).max(2),
    saturation: z.number().min(0).max(3),
    gamma: z.number().min(0.5).max(2),
    autoLevel: z.boolean(),
  }),
});

const rotationSchema = z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]);
const sec = z.number().min(0).max(1_000_000);
const editTextSchema = z.object({
  id: z.string().min(1).max(64),
  text: z.string().max(500),
  x: z.enum(TEXT_X),
  y: z.enum(TEXT_Y),
  fontSize: z.number().min(8).max(400),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  boxed: z.boolean(),
  startSec: sec,
  endSec: sec.nullable(),
});
const keyframeSchema = z.object({
  t: z.number().min(0).max(86_400),
  v: z.number().min(-10).max(10),
});
const keyframeList = z.array(keyframeSchema).max(100);
const lookFilters = z.object({
  brightness: z.number().min(-0.5).max(0.5),
  contrast: z.number().min(0.5).max(2),
  saturation: z.number().min(0).max(3),
});

const editClipSchema = z.object({
  id: z.string().min(1).max(64),
  path: absolutePath,
  fileName: z.string().min(1).max(255),
  sourceDurationSec: sec,
  sourceWidth: z.number().int().min(1).max(16_384),
  sourceHeight: z.number().int().min(1).max(16_384),
  hasAudio: z.boolean(),
  inSec: sec,
  outSec: sec,
  speed: z.number().min(0.25).max(4),
  volume: z.number().min(0).max(2),
  mute: z.boolean(),
  rotate: rotationSchema,
  flipH: z.boolean(),
  flipV: z.boolean(),
  filters: z.object({
    brightness: z.number().min(-0.5).max(0.5),
    contrast: z.number().min(0.5).max(2),
    saturation: z.number().min(0).max(3),
    sharpen: z.number().min(0).max(2),
    denoise: z.number().min(0).max(10),
  }),
  stabilize: z.boolean(),
  transition: z.object({ type: z.enum(TRANSITIONS), durationSec: z.number().min(0.1).max(5) }),
  texts: z.array(editTextSchema).max(500),
  motion: z
    .object({ zoom: keyframeList, panX: keyframeList, panY: keyframeList, volume: keyframeList })
    .optional(),
  hdr: z.boolean().optional(),
  bitDepth: z.number().int().min(1).max(32).nullable().optional(),
  label: z.string().max(120).optional(),
  noiseReduce: z.enum(['off', 'light', 'strong']).optional(),
  deinterlace: z.boolean().optional(),
  vocal: z.enum(['off', 'reduce', 'isolate']).optional(),
  audioChannels: z.number().int().min(0).max(64).nullable().optional(),
  fadeInSec: z.number().min(0).max(600).optional(),
  fadeOutSec: z.number().min(0).max(600).optional(),
  still: z.boolean().optional(),
  stillSec: z.number().min(0.1).max(3600).optional(),
});
export const kcpFileSchema = z.object({
  format: z.literal('kcp'),
  version: z.literal(1),
  project: z.lazy(() => editProjectSchema),
});

const editTrackClipSchema = z
  .object({
    id: idSchema,
    path: absolutePath,
    fileName: z.string().min(1).max(255),
    kind: z.enum(TRACK_CLIP_KINDS),
    sourceDurationSec: sec,
    sourceWidth: z.number().int().min(0).max(65_536),
    sourceHeight: z.number().int().min(0).max(65_536),
    hasAudio: z.boolean(),
    startSec: z.number().min(0).max(86_400),
    inSec: sec,
    outSec: sec,
    volume: z.number().min(0).max(2),
    mute: z.boolean(),
    x: z.number().min(-1).max(2),
    y: z.number().min(-1).max(2),
    scale: z.number().min(0.02).max(2),
    opacity: z.number().min(0).max(1),
    anim: z.object({
      x: keyframeList,
      y: keyframeList,
      scale: keyframeList,
      opacity: keyframeList,
      volume: keyframeList,
    }),
    speed: z.number().min(0.25).max(4).optional(),
    rotate: rotationSchema.optional(),
    flipH: z.boolean().optional(),
    flipV: z.boolean().optional(),
    filters: lookFilters.optional(),
  })
  .refine((c) => c.outSec > c.inSec, { message: '끝 시점이 시작보다 커야 합니다' });
const editTrackSchema = z.object({
  id: idSchema,
  kind: z.enum(TRACK_KINDS),
  name: z.string().min(1).max(60),
  enabled: z.boolean(),
  clips: z.array(editTrackClipSchema).max(200),
});

export const editProjectSchema = z.object({
  id: idSchema,
  name: z.string().min(1).max(120),
  clips: z.array(editClipSchema).max(200),
  music: z
    .object({
      path: absolutePath,
      fileName: z.string().min(1).max(255),
      sourceDurationSec: sec,
      volume: z.number().min(0).max(2),
      fadeInSec: z.number().min(0).max(30),
      fadeOutSec: z.number().min(0).max(30),
      loop: z.boolean(),
      originalMix: z.number().min(0).max(1),
    })
    .nullable(),
  watermark: z
    .object({
      path: absolutePath,
      fileName: z.string().min(1).max(255),
      position: z.enum(WATERMARK_POSITIONS),
      scale: z.number().min(0.05).max(1),
      opacity: z.number().min(0).max(1),
    })
    .nullable(),
  canvas: z.object({
    preset: z.enum(CANVAS_PRESETS),
    fps: z.union([z.literal('auto'), z.literal(24), z.literal(30), z.literal(60)]),
  }),
  output: z.object({
    container: z.enum(OUTPUT_CONTAINERS),
    codec: z.enum(VIDEO_CODECS),
    crf: z.number().int().min(10).max(40),
    preset: z.enum(EDIT_PRESETS),
    noAudio: z.boolean().optional(),
    hdrToSdr: z.boolean().optional(),
    normalizeAudio: z.boolean().optional(),
    hardware: z.boolean().optional(),
  }),
  tracks: z.array(editTrackSchema).max(20).default([]),
  createdAt: z.string().max(40),
  updatedAt: z.string().max(40),
});
const exportTargetSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('suffix'),
    suffix: z
      .string()
      .min(1)
      .max(40)
      .regex(/^[^\\/:*?"<>|\0]+$/, '접미사에 사용할 수 없는 문자가 있습니다'),
  }),
  z.object({ kind: z.literal('path'), path: absolutePath }),
]);

export const libraryQuerySchema = z.object({
  rootId: idSchema.nullable(),
  dir: absolutePath.nullable(),
  kinds: z.array(z.enum(MEDIA_KINDS)).max(3),
  search: z.string().max(200),
  minRating: z.number().int().min(0).max(5),
  label: z.enum(MEDIA_LABELS).nullable(),
  tags: z.array(z.string().min(1).max(60)).max(50),
  compressed: z.enum(['any', 'yes', 'no']),
  includeMissing: z.boolean(),
  sort: z.enum(LIBRARY_SORTS),
  order: z.enum(['asc', 'desc']),
  limit: z.number().int().min(1).max(1000),
  offset: z.number().int().min(0),
});

const voidSchema = z.undefined().or(z.null()).optional();
const nasFolder = z
  .string()
  .max(2048)
  .refine((v) => validNasManagedPath(v));
const nasFile = z
  .string()
  .min(1)
  .max(2048)
  .refine((v) => validNasManagedPath(v, false));
const nasPaths = z.array(nasFile).min(1).max(200);
const nasName = z.string().refine((v) => validNasSegment(v) && !nasInternalName(v));
const nasOperation = z.discriminatedUnion('type', [
  z.object({ type: z.literal('mkdir'), id: idSchema, parent: nasFolder, name: nasName }).strict(),
  z.object({ type: z.literal('rename'), id: idSchema, path: nasFile, name: nasName }).strict(),
  z
    .object({
      type: z.enum(['copy', 'move']),
      id: idSchema,
      paths: nasPaths,
      destinationId: idSchema,
      parent: nasFolder,
    })
    .strict(),
  z.object({ type: z.literal('trash'), id: idSchema, paths: nasPaths }).strict(),
  z
    .object({
      type: z.literal('restore'),
      id: idSchema,
      trashIds: z.array(idSchema).min(1).max(200),
    })
    .strict(),
]);

/** 채널별 요청 스키마. InvokeContract 와 1:1 로 대응해야 한다. */
export const invokeSchemas: Record<InvokeChannel, z.ZodType> = {
  'plex:status': voidSchema,
  'plex:configure': plexConfigSchema,
  'plex:sections': plexContextSchema,
  'plex:list': plexListSchema,
  'plex:poster': plexItemSchema,
  'plex:play': plexItemSchema.extend({ resume: z.boolean() }).strict(),
  'plex:watched': plexItemSchema.extend({ watched: z.boolean() }).strict(),
  'youtube:openExternal': z
    .object({
      videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
      startSec: z.number().int().min(0).max(MAX_YOUTUBE_START_SEC),
    })
    .strict(),
  'audioEdit:open': voidSchema,
  'audioEdit:nas.open': z
    .object({ id: idSchema, relativePath: z.string().refine(validNasRelative) })
    .strict(),
  'audioEdit:waveform': z
    .object({ sourceId: z.uuid(), trackIndex: z.number().int().min(0).max(65535) })
    .strict(),
  'audioEdit:preview': audioEditSchema,
  'audioEdit:export': audioEditSchema,
  'audioEdit:status': z.object({ id: z.uuid() }).strict(),
  'audioEdit:cancel': voidSchema,
  'player:dsp': z
    .object({
      enabled: z.boolean(),
      voice: z.boolean(),
      normalize: z.boolean(),
      limiter: z.boolean(),
      spatial: z.boolean(),
      voiceAmount: z.number().min(0).max(100),
      spatialAmount: z.number().min(0).max(100),
      ceilingDb: z.number().min(-12).max(-0.3),
    })
    .strict(),
  'music:folder': voidSchema,
  'music:cancel': voidSchema,
  'music:nasFolder': z
    .object({ id: idSchema, relativePath: z.string().refine(validNasRelative) })
    .strict(),
  'music:pick': voidSchema,
  'music:nas': z
    .object({ id: idSchema, relativePath: z.string().refine(validNasRelative) })
    .strict(),
  'music:native': z.object({ id: idSchema }),
  'online:browser': onlineBrowserCommandSchema,
  'youtube:openMusic': voidSchema,
  'youtube:clipboardUrl': voidSchema,
  'auth:status': voidSchema,
  'auth:unlock': z.object({ password: z.string().min(1).max(256) }).strict(),
  'auth:lock': voidSchema,
  'auth:configure': z
    .object({
      currentPassword: z.string().max(256),
      primaryPassword: z.string().min(8).max(256),
      coverPassword: z.string().min(8).max(256),
    })
    .strict(),
  'auth:disable': z.object({ currentPassword: z.string().max(256) }).strict(),
  'nas:list': voidSchema,
  'nas:directory': z
    .object({
      id: idSchema,
      relativePath: nasFolder,
      offset: z.number().int().min(0).max(100000),
      foldersOnly: z.boolean().optional(),
    })
    .strict(),
  'nas:files.start': nasOperation,
  'nas:files.tasks': voidSchema,
  'nas:files.cancel': z.object({ id: idSchema }).strict(),
  'nas:files.trash': z.object({ id: idSchema }).strict(),
  'nas:files.upload': z.object({ id: idSchema, parent: nasFolder }).strict(),
  'nas:files.download': z.object({ id: idSchema, paths: nasPaths }).strict(),
  'nas:files.copyPath': z
    .object({ id: idSchema, paths: z.array(nasFolder).min(1).max(200) })
    .strict(),
  'nas:files.explorer': z.object({ id: idSchema, relativePath: nasFolder }).strict(),
  'nas:credentials.status': z.object({ id: idSchema }).strict(),
  'nas:credentials.remove': z.object({ id: idSchema }).strict(),
  'nas:credentials.save': z
    .object({
      id: idSchema,
      username: z
        .string()
        .trim()
        .min(1)
        .max(256)
        .refine((v) => !Array.from(v).some((c) => c.charCodeAt(0) < 32)),
      password: z
        .string()
        .min(1)
        .max(1024)
        .refine((v) => !v.includes('\0')),
    })
    .strict(),
  'nas:save': z
    .object({
      name: z.string().trim().min(1).max(80),
      path: z
        .string()
        .max(2048)
        .refine((value) => {
          try {
            normalizeNasPath(value);
            return true;
          } catch {
            return false;
          }
        }),
    })
    .strict(),
  'nas:remove': z.object({ id: idSchema }).strict(),
  'nas:browse': z
    .object({
      id: idSchema,
      relativePath: z.string().refine(validNasRelative),
      offset: z.number().int().min(0).max(100_000),
    })
    .strict(),
  'nas:play': z
    .object({ id: idSchema, relativePath: z.string().refine(validNasRelative) })
    .strict(),
  'nas:explorer': z.object({ id: idSchema }).strict(),
  'nas:addLibrary': z
    .object({
      id: idSchema,
      relativePath: z.string().refine(validNasRelative),
      includeSubfolders: z.boolean(),
    })
    .strict(),
  'player:status': voidSchema,
  'player:open': z.object({ itemId: idSchema }).strict(),
  'player:close': voidSchema,
  'player:command': z.discriminatedUnion('command', [
    z
      .object({ command: z.enum(['playPause', 'stop', 'preferences', 'advanced', 'focus']) })
      .strict(),
    z
      .object({
        command: z.literal('seek'),
        value: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      })
      .strict(),
    z
      .object({
        command: z.literal('rate'),
        value: z
          .number()
          .min(0.1)
          .max(4)
          .refine((n) => Math.abs(n * 10 - Math.round(n * 10)) < 0.00001),
      })
      .strict(),
    z.object({ command: z.literal('volume'), value: z.number().int().min(0).max(100) }).strict(),
    z.object({ command: z.literal('mute'), value: z.boolean() }).strict(),
  ]),
  'native:status': voidSchema,
  'native:open': z.object({ itemId: idSchema }).strict(),
  'native:stop': voidSchema,
  'app:info': voidSchema,
  'tools:status': voidSchema,
  'tools:recheck': voidSchema,
  'settings:get': voidSchema,
  'settings:update': appSettingsSchema.partial(),
  'jobs:pickFiles': voidSchema,
  'jobs:pickFolder': z.object({ includeSubfolders: z.boolean() }),
  'jobs:addPaths': z.object({
    paths: z.array(absolutePath).max(5000),
    includeSubfolders: z.boolean(),
  }),
  'jobs:list': voidSchema,
  'jobs:updateSettings': z.object({ id: idSchema, settings: jobSettingsSchema.partial() }),
  'jobs:move': z.object({ id: idSchema, direction: z.enum(['up', 'down']) }),
  'jobs:start': z.object({ ids: z.array(idSchema).max(5000).nullable() }),
  'jobs:unqueue': z.object({ id: idSchema }),
  'jobs:cancel': z.object({ id: idSchema }),
  'jobs:retry': z.object({ id: idSchema }),
  'jobs:remove': z.object({ id: idSchema }),
  'jobs:recommend': z.object({ id: idSchema }),
  'jobs:cancelRecommend': z.object({ id: idSchema }),
  'queue:state': voidSchema,
  'queue:setPaused': z.object({ paused: z.boolean() }),
  'history:list': z.object({
    limit: z.number().int().min(1).max(500),
    offset: z.number().int().min(0),
  }),
  'shell:showInFolder': z.object({ path: absolutePath }),
  'logs:export': z.object({ maskPaths: z.boolean() }),
  'library:roots.list': voidSchema,
  'library:roots.add': z.object({ includeSubfolders: z.boolean() }),
  'library:roots.addPath': z.object({ path: absolutePath, includeSubfolders: z.boolean() }),
  'library:roots.remove': z.object({ id: idSchema }),
  'library:roots.reindex': z.object({ id: idSchema }),
  'library:indexing.state': voidSchema,
  'library:indexing.cancel': voidSchema,
  'library:tree': z.object({ rootId: idSchema }),
  'library:items.query': libraryQuerySchema,
  'cinema:query': cinemaQuerySchema,
  'translator:status': z.void(),
  'translator:configure': translatorConfigSchema,
  'translator:translate': translateCaptionSchema,
  'player:dualCaption': dualCaptionSchema,
  'subtitles:online.status': z.void(),
  'subtitles:online.configure': onlineSubtitleConfigSchema,
  'subtitles:online.search': onlineSubtitleSearchSchema,
  'subtitles:online.download': z
    .object({
      itemId: z.string().min(1).max(500),
      candidateId: z.uuid(),
      saveBesideVideo: z.boolean().optional(),
      target: z.enum(['browser', 'native']),
    })
    .strict(),
  'subtitles:online.apply': z
    .object({
      itemId: z.string().min(1).max(500),
      subtitleId: z.uuid(),
      target: z.enum(['browser', 'native']),
    })
    .strict(),
  'subtitles:online.saved': z.object({ itemId: z.string().min(1).max(500) }).strict(),
  'subtitles:online.saveSidecar': z
    .object({ itemId: z.string().min(1).max(500), subtitleId: z.uuid() })
    .strict(),
  'cinema:import.start': z.object({ ids: z.array(idSchema).min(1).max(200) }).strict(),
  'cinema:import.cancel': z.void(),
  'cinema:import.status': z.void(),
  'cinema:nas.add': z.object({ id: idSchema }).strict(),
  'cinema:get': z.object({ id: idSchema }).strict(),
  'cinema:save': z.object({ id: idSchema, info: movieInfoSchema }).strict(),
  'cinema:flags': z
    .object({ id: idSchema, watchlist: z.boolean().optional(), watched: z.boolean().optional() })
    .strict(),
  'cinema:sidecar': z.object({ id: idSchema }).strict(),
  'cinema:poster': z.object({ id: idSchema }).strict(),
  'cinema:provider.status': z.void(),
  'cinema:provider.configure': z
    .object({
      enabled: z.boolean(),
      token: z
        .string()
        .trim()
        .min(10)
        .max(4096)
        .regex(/^[A-Za-z0-9._-]+$/)
        .optional(),
    })
    .strict(),
  'cinema:search': z.object({ query: z.string().trim().min(1).max(200) }).strict(),
  'cinema:match': z.object({ id: idSchema, movieId: z.number().int().positive() }).strict(),
  'cinema:play': z.object({ id: idSchema, resume: z.boolean() }).strict(),
  'cinema:sync': z.object({ rootId: idSchema.nullable() }).strict(),
  'library:item.get': z.object({ id: idSchema }),
  'library:meta.set': z.object({
    id: idSchema,
    rating: z.number().int().min(0).max(5).optional(),
    label: z.enum(MEDIA_LABELS).nullable().optional(),
    note: z.string().max(2000).nullable().optional(),
  }),
  'library:tags.list': voidSchema,
  'library:tags.set': z.object({ id: idSchema, tags: z.array(z.string().min(1).max(60)).max(50) }),
  'library:thumb': z.object({ id: idSchema }),
  'library:scrub': z.object({ id: idSchema }),
  'library:source': z.object({ ref: mediaRefSchema }),
  'library:frame': z.object({ ref: mediaRefSchema, timeSec: z.number().min(0).max(1_000_000) }),
  'library:proxy.create': z.object({ id: idSchema }),
  'library:settingsPreview.create': z.object({
    jobId: idSchema,
    startSec: z.number().min(0).max(1_000_000),
    durationSec: z.number().min(1).max(60),
  }),
  'library:preview.cancel': z.object({ previewId: idSchema }),
  'library:previews.list': z.object({ sourceKey: z.string().min(1).max(200) }),
  'library:preview.remove': z.object({ previewId: idSchema }),
  'library:enqueue': z.object({ ids: z.array(idSchema).max(5000) }),
  'library:duplicates': voidSchema,
  'library:duplicates.verify': z.object({ ids: z.array(idSchema).min(2).max(200) }),
  'library:cache.stats': voidSchema,
  'library:cache.clear': voidSchema,
  'library:extractAudio': z.object({ id: idSchema }),
  'library:cut': z.object({
    id: idSchema,
    startSec: z.number().min(0).max(1_000_000),
    endSec: z.number().min(0).max(1_000_000),
    mode: z.enum(CUT_MODES),
  }),
  'library:cutRanges': z.object({
    id: idSchema,
    ranges: z
      .array(
        z.object({
          startSec: z.number().min(0).max(1_000_000),
          endSec: z.number().min(0).max(1_000_000),
        }),
      )
      .min(1)
      .max(20),
    mode: z.enum(CUT_MODES),
  }),
  'library:saveFrame': z.object({
    id: idSchema,
    timeSec: z.number().min(0).max(1_000_000),
  }),
  'library:subtitles': z.object({ id: idSchema }),
  'library:pixel': z.object({
    id: idSchema,
    x: z.number().int().min(0).max(MAX_IMAGE_DIM),
    y: z.number().int().min(0).max(MAX_IMAGE_DIM),
  }),
  'image:open': z.object({ path: absolutePath }),
  'image:pickOpen': voidSchema,
  'image:preview': z.object({
    path: absolutePath,
    ops: imageEditOpsSchema,
    maxWidth: z.number().int().min(64).max(4096),
  }),
  'image:export': z.object({
    path: absolutePath,
    ops: imageEditOpsSchema,
    format: z.enum(IMAGE_EXPORT_FORMATS),
    quality: z.number().int().min(1).max(100),
    target: exportTargetSchema,
  }),
  'image:pickSavePath': z.object({
    defaultName: z.string().min(1).max(255),
    format: z.enum(['jpeg', 'png', 'webp', 'bmp', 'gif']),
  }),
  'viewer:pickFile': voidSchema,
  'viewer:pickFolder': voidSchema,
  'viewer:listFolder': z.object({ path: absolutePath }),
  'archive:list': z.object({ path: absolutePath }),
  'archive:open': z.object({ path: absolutePath, name: z.string().min(1).max(1024) }),
  'library:keyframes': z.object({ id: idSchema }),
  'library:stripMetadata': z.object({ id: idSchema }),
  'window:alwaysOnTop': z.object({ on: z.boolean() }),
  'edit:exportKcp': z.object({ projectId: idSchema }),
  'edit:importKcp': voidSchema,
  'edit:projects.list': voidSchema,
  'edit:project.create': z.object({ name: z.string().min(1).max(120) }),
  'edit:project.get': z.object({ id: idSchema }),
  'edit:project.save': z.object({ project: editProjectSchema }),
  'edit:project.delete': z.object({ id: idSchema }),
  'edit:source.probe': z.object({ path: absolutePath }),
  'edit:pickMedia': z.object({ kind: z.enum(['video', 'audio', 'image']) }),
  'edit:frame': z.object({ path: absolutePath, timeSec: sec }),
  'edit:mediaUrl': z.object({ path: absolutePath }),
  'edit:lossless.check': z.object({ projectId: idSchema }),
  'edit:missing': z.object({ projectId: idSchema }),
  'edit:subtitle.read': voidSchema,
  'edit:relink': z.object({ projectId: idSchema, oldPath: absolutePath, newPath: absolutePath }),
  'edit:lossless.merge': z.object({ projectId: idSchema, target: exportTargetSchema.nullable() }),
  'edit:waveform': z.object({ path: absolutePath }),
  'edit:render': z.object({
    projectId: idSchema,
    expectedRevision: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    mode: z.enum(['proxy', 'export']),
    target: exportTargetSchema.nullable(),
    /** 선택 구간만 내보내기 (프로젝트는 바뀌지 않는다) */
    range: z.object({ startSec: sec, endSec: sec }).nullable().optional(),
  }),
  'edit:render.cancel': z.object({ renderId: idSchema }),
  'edit:pickExportPath': z.object({
    defaultName: z.string().min(1).max(255),
    ext: z.enum(['mp4', 'mkv']),
  }),
  'capture:sources': voidSchema,
  'capture:take': z.object({
    sourceId: z.string().min(1).max(200),
    delaySec: z.number().int().min(0).max(30),
    hideApp: z.boolean(),
    options: captureOptionsSchema.optional(),
  }),
  'capture:workspace': z.discriminatedUnion('action', [
    z.object({ action: z.literal('list') }).strict(),
    z.object({ action: z.literal('cancel') }).strict(),
    z.object({ action: z.literal('pickFolder') }).strict(),
    z.object({ action: z.literal('settings'), settings: captureSettingsSchema }).strict(),
    z.object({ action: z.literal('pin'), id: z.uuid(), pinned: z.boolean() }).strict(),
    ...(['remove', 'save', 'print'] as const).map((action) =>
      z.object({ action: z.literal(action), ids: z.array(z.uuid()).min(1).max(50) }).strict(),
    ),
    z
      .object({
        action: z.literal('edit'),
        path: z.string().min(1).max(4096),
        ops: imageEditOpsSchema,
        saved: z.boolean().optional(),
      })
      .strict(),
    z
      .object({
        action: z.literal('copy'),
        path: z.string().min(1).max(4096),
        ops: imageEditOpsSchema,
      })
      .strict(),
    z
      .object({
        action: z.literal('ocr'),
        path: z.string().min(1).max(4096),
        ops: imageEditOpsSchema,
      })
      .strict(),
    z
      .object({
        action: z.literal('faces'),
        path: z.string().min(1).max(4096),
        ops: imageEditOpsSchema,
      })
      .strict(),
    z
      .object({
        action: z.literal('printImage'),
        path: z.string().min(1).max(4096),
        ops: imageEditOpsSchema,
      })
      .strict(),
  ]),
};
