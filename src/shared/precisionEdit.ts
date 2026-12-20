import type { EditClip, EditProject } from './types/domain';
import { sliceMotion } from './keyframes';
import { clipDuration } from './clipTime';
import { MIN_PIECE_SEC } from './timelineCut';

/** Sequence frame grid, not a claim that VFR source frames have equal durations. */
export function sequenceFps(project: Pick<EditProject, 'canvas'>): number {
  return project.canvas.fps === 'auto' ? 30 : project.canvas.fps;
}
export function stepFrame(time: number, frames: number, fps: number, total: number): number {
  if (![time, frames, fps, total].every(Number.isFinite) || fps <= 0) return 0;
  return Math.max(0, Math.min(total, (Math.round(time * fps) + Math.trunc(frames)) / fps));
}
export function timecode(time: number, fps: number): string {
  const n = Math.max(0, Math.round(time * fps));
  const seconds = Math.floor(n / fps);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60, n % fps]
    .map((value) => String(value).padStart(2, '0'))
    .join(':');
}
/** Current sequences support integer 24/30/60fps non-drop timecode. */
export function parseTimecode(value: string, fps: number): number | null {
  const match = /^(\d{2,4}):(\d{2}):(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match || ![24, 30, 60].includes(fps)) return null;
  const h = Number(match[1]),
    m = Number(match[2]),
    s = Number(match[3]),
    f = Number(match[4]);
  return m < 60 && s < 60 && f < fps ? h * 3600 + m * 60 + s + f / fps : null;
}
export function fitTimeline(total: number, width: number): number {
  return Math.min(200, Math.max(0.001, (width - 44) / Math.max(0.001, total)));
}
export function timelineTicks(
  total: number,
  pixelsPerSecond: number,
  left = 0,
  width = 1200,
): number[] {
  const desired = 80 / Math.max(0.001, pixelsPerSecond);
  const magnitude = 10 ** Math.floor(Math.log10(desired));
  const step = [1, 2, 5, 10].map((n) => n * magnitude).find((n) => n >= desired) ?? magnitude * 10;
  const first = Math.max(0, Math.floor((left - 80) / pixelsPerSecond / step));
  const last = Math.min(
    Math.floor(total / step),
    Math.ceil((left + width + 80) / pixelsPerSecond / step),
  );
  return Array.from(
    { length: Math.max(0, Math.min(2000, last - first + 1)) },
    (_, i) => (first + i) * step,
  );
}
export interface PrecisionResult {
  clips: EditClip[];
  frames: number;
  reason: string | null;
}
export function precisionEdit(
  clips: EditClip[],
  id: string,
  mode: 'slip' | 'roll',
  frames: number,
  fps: number,
): PrecisionResult {
  const unchanged = (reason: string): PrecisionResult => ({ clips, frames: 0, reason });
  if (!Number.isInteger(frames) || ![24, 30, 60].includes(fps))
    return unchanged('프레임 설정을 확인하세요.');
  const index = clips.findIndex((c) => c.id === id),
    left = clips[index];
  if (!left || left.still) return unchanged('일반 메인 영상 클립을 선택하세요.');
  if (mode === 'slip') {
    const lo = Math.ceil((-left.inSec / left.speed) * fps - 1e-7);
    const hi = Math.floor(((left.sourceDurationSec - left.outSec) / left.speed) * fps + 1e-7);
    const count = Math.min(hi, Math.max(lo, frames));
    if (!count) return unchanged('원본의 여유 구간이 없습니다.');
    const delta = (count / fps) * left.speed;
    return {
      clips: clips.map((c) =>
        c.id === id
          ? {
              ...c,
              inSec: Math.max(0, c.inSec + delta),
              outSec: Math.min(c.sourceDurationSec, c.outSec + delta),
            }
          : c,
      ),
      frames: count,
      reason: null,
    };
  }
  const right = clips[index + 1],
    previous = clips[index - 1];
  if (!right || right.still) return unchanged('오른쪽에 일반 영상 클립이 있어야 합니다.');
  if (
    left.transition.type !== 'none' ||
    right.transition.type !== 'none' ||
    (previous && previous.transition.type !== 'none')
  )
    return unchanged('롤링은 인접 전환이 없는 컷 경계에서 지원합니다.');
  const minDuration = Math.max(MIN_PIECE_SEC, 1 / fps);
  const lo = Math.ceil(
    Math.max(minDuration - clipDuration(left), -right.inSec / right.speed) * fps - 1e-7,
  );
  const hi = Math.floor(
    Math.min(
      (left.sourceDurationSec - left.outSec) / left.speed,
      clipDuration(right) - minDuration,
    ) *
      fps +
      1e-7,
  );
  const count = Math.max(lo, Math.min(hi, frames));
  if (!count || lo > hi) return unchanged('컷을 옮길 원본 여유 구간이 없습니다.');
  const delta = count / fps,
    rightDuration = clipDuration(right) - delta;
  const texts = right.texts.flatMap((text) => {
    const startSec = Math.max(0, text.startSec - delta),
      end = Math.min(rightDuration, (text.endSec ?? clipDuration(right)) - delta);
    return end > startSec ? [{ ...text, startSec, endSec: text.endSec === null ? null : end }] : [];
  });
  return {
    clips: clips.map((c, i) =>
      i === index
        ? {
            ...c,
            outSec: c.outSec + delta * c.speed,
            motion: sliceMotion(c.motion, 0, clipDuration(c) + delta),
            fadeInSec: Math.min(c.fadeInSec ?? 0, clipDuration(c) + delta),
            fadeOutSec: Math.min(c.fadeOutSec ?? 0, clipDuration(c) + delta),
          }
        : i === index + 1
          ? {
              ...c,
              inSec: Math.max(0, c.inSec + delta * c.speed),
              texts,
              motion: sliceMotion(c.motion, delta, clipDuration(c)),
              fadeInSec: Math.min(c.fadeInSec ?? 0, rightDuration),
              fadeOutSec: Math.min(c.fadeOutSec ?? 0, rightDuration),
            }
          : c,
    ),
    frames: count,
    reason: null,
  };
}

/** Rendering identity excludes project naming and bookkeeping. */
export function renderIdentity(project: EditProject): string {
  const { clips, tracks, music, watermark, canvas, output } = project;
  return JSON.stringify(canonical({ clips, tracks, music, watermark, canvas, output }));
}

/** Zod and JSON roundtrips may reorder keys or omit undefined optional properties. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    const input = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(input)
        .sort()
        .filter((key) => input[key] !== undefined)
        .map((key) => [key, canonical(input[key])]),
    );
  }
  return value;
}
