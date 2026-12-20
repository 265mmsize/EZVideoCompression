import { z } from 'zod';

export interface AudioEditorTrack {
  index: number;
  codec: string;
  sampleRate: number;
  channels: number;
  bitDepth: number | null;
  duration: number;
}
export interface AudioEditorSource {
  id: string;
  name: string;
  tracks: AudioEditorTrack[];
}
export interface AudioRange {
  start: number;
  end: number;
}
export interface AudioEditRequest {
  sourceId: string;
  trackIndex: number;
  range: AudioRange;
  gainDb: number;
  sampleRate: 44100 | 48000;
  channels: 1 | 2;
}
export interface AudioEditClip {
  version: 1;
  sourceId: string;
  trackIndex: number;
  range: AudioRange;
  gainDb: number;
}
export interface AudioWaveform {
  peaks: number[];
  bucketSeconds: number;
  duration: number;
}
export interface AudioEditJob {
  id: string;
  sourceId: string;
  kind: 'waveform' | 'preview' | 'export';
  state: 'running' | 'done' | 'cancelled' | 'failed';
  progress: number;
  error: string | null;
  waveform?: AudioWaveform;
  preview?: { url: string; range: AudioRange };
  outputPath?: string;
}
export const audioRangeSchema = z
  .object({
    start: z.number().min(0).max(43200),
    end: z.number().positive().max(43200),
  })
  .strict()
  .refine((range) => range.end - range.start >= 0.01, '구간은 0.01초 이상이어야 합니다.');
export const audioEditSchema = z
  .object({
    sourceId: z.uuid(),
    trackIndex: z.number().int().min(0).max(65535),
    range: audioRangeSchema,
    gainDb: z.number().min(-24).max(12),
    sampleRate: z.union([z.literal(44100), z.literal(48000)]),
    channels: z.union([z.literal(1), z.literal(2)]),
  })
  .strict();

/** Filter arguments are numeric and created in Main; callers never supply FFmpeg syntax. */
export function audioEditFilter(request: AudioEditRequest): string {
  const value = audioEditSchema.parse(request);
  return `asetpts=PTS-STARTPTS,atrim=start=${value.range.start.toFixed(6)}:end=${value.range.end.toFixed(6)},asetpts=PTS-STARTPTS,volume=${value.gainDb.toFixed(3)}dB`;
}
