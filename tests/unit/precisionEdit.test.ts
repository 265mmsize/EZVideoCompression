import { expect, it } from 'vitest';
import type { EditClip } from '../../src/shared/types/domain';
import { newProject } from '../../src/main/services/edit/VideoEditService';
import { projectDurationSec } from '../../src/main/services/edit/EditGraphBuilder';
import {
  fitTimeline,
  parseTimecode,
  precisionEdit,
  renderIdentity,
  stepFrame,
  timecode,
  timelineTicks,
} from '../../src/shared/precisionEdit';

export function clip(id: string, patch: Partial<EditClip> = {}): EditClip {
  return {
    id,
    path: '/fixture.mp4',
    fileName: 'fixture.mp4',
    sourceDurationSec: 30,
    sourceWidth: 320,
    sourceHeight: 180,
    hasAudio: true,
    inSec: 5,
    outSec: 10,
    speed: 1,
    volume: 1,
    mute: false,
    rotate: 0,
    flipH: false,
    flipV: false,
    filters: { brightness: 0, contrast: 1, saturation: 1, sharpen: 0, denoise: 0 },
    stabilize: false,
    transition: { type: 'none', durationSec: 1 },
    texts: [],
    ...patch,
  };
}
it.each([24, 30, 60])(
  'roundtrips %ifps sequence timecode without cumulative frame drift',
  (fps) => {
    for (const frame of [0, 1, fps - 1, fps, 3600 * fps, 12 * 3600 * fps + 7]) {
      const value = frame / fps;
      expect(parseTimecode(timecode(value, fps), fps)).toBe(value);
      expect(stepFrame(value, 1, fps, 50000)).toBe((frame + 1) / fps);
    }
    expect(parseTimecode('00:00:00:99', fps)).toBeNull();
    expect(parseTimecode('00:60:00:00', fps)).toBeNull();
    expect(parseTimecode('invalid', fps)).toBeNull();
  },
);
it('fits hour-long timelines and bounds ruler nodes at every zoom level', () => {
  expect(3600 * fitTimeline(3600, 1000) + 40).toBeLessThanOrEqual(1000);
  for (const zoom of [0.001, 0.01, 1, 10, 200])
    expect(timelineTicks(43200, zoom).length).toBeLessThanOrEqual(2000);
  expect(stepFrame(0.017, -1, 30, 10)).toBe(0);
  expect(stepFrame(10, 1, 30, 10)).toBe(10);
  const scrolled = timelineTicks(10800, 100, 720000, 1000);
  expect(scrolled[0]).toBeGreaterThan(7190);
  expect(scrolled.at(-1)).toBeGreaterThan(7200);
  expect(scrolled.length).toBeLessThan(25);
});
it('slips source handles at sequence-frame precision without moving effects or duration', () => {
  const source = clip('a', { speed: 2 });
  const result = precisionEdit([source], 'a', 'slip', 15, 30);
  expect(result.frames).toBe(15);
  expect(result.clips[0]?.inSec).toBe(6);
  expect(result.clips[0]?.outSec).toBe(11);
  expect(source.inSec).toBe(5);
  expect(result.clips[0]?.texts).toBe(source.texts);
  expect(precisionEdit([clip('a', { inSec: 0 })], 'a', 'slip', -1, 30).reason).toBeTruthy();
  expect(precisionEdit([source], 'a', 'slip', 99999, 30).clips[0]?.outSec).toBe(30);
});
it('rolls a cut with different speeds while preserving full timeline and unrelated tracks', () => {
  const clips = [clip('a', { speed: 2 }), clip('b', { speed: 0.5 })];
  const project = { ...newProject('test', ''), clips };
  const result = precisionEdit(clips, 'a', 'roll', 15, 30);
  expect(result.clips[0]?.outSec).toBe(11);
  expect(result.clips[1]?.inSec).toBe(5.25);
  expect(projectDurationSec({ ...project, clips: result.clips })).toBe(projectDurationSec(project));
  expect(clips[0]?.outSec).toBe(10);
});
it('limits rolling to available handles and preserves a renderable minimum clip duration', () => {
  for (const fps of [24, 30, 60])
    for (const speed of [0.25, 1, 4])
      for (const frames of [-10000, -1, 1, 10000]) {
        const clips = [clip('a', { speed }), clip('b', { speed: 0.5 })];
        const result = precisionEdit(clips, 'a', 'roll', frames, fps);
        const project = newProject('test', '');
        expect(projectDurationSec({ ...project, clips: result.clips })).toBeCloseTo(
          projectDurationSec({ ...project, clips }),
          8,
        );
        for (const c of result.clips) {
          expect(c.inSec).toBeGreaterThanOrEqual(0);
          expect(c.outSec).toBeLessThanOrEqual(c.sourceDurationSec + 1e-8);
          expect((c.outSec - c.inSec) / c.speed).toBeGreaterThanOrEqual(0.199999);
        }
      }
});
it('refuses transition and freeze-frame boundaries without modifying the project', () => {
  const clips = [clip('a', { transition: { type: 'fade', durationSec: 0.5 } }), clip('b')];
  expect(precisionEdit(clips, 'a', 'roll', 1, 30).clips).toBe(clips);
  expect(precisionEdit([clip('a', { still: true })], 'a', 'slip', 1, 30).reason).toBeTruthy();
  expect(precisionEdit([clip('a')], 'a', 'roll', 1, 30).reason).toBeTruthy();
});
it('shifts right clip captions and interpolates motion when rolling trims its head', () => {
  const right = clip('b', {
    texts: [
      {
        id: 'text',
        text: 'caption',
        x: 'center',
        y: 'bottom',
        fontSize: 24,
        color: '#ffffff',
        boxed: false,
        startSec: 0.25,
        endSec: 2,
      },
    ],
    motion: {
      zoom: [
        { t: 0, v: 1 },
        { t: 2, v: 2 },
      ],
      panX: [],
      panY: [],
      volume: [],
    },
  });
  const result = precisionEdit([clip('a'), right], 'a', 'roll', 30, 30);
  expect(result.clips[1]?.texts[0]).toMatchObject({ startSec: 0, endSec: 1 });
  expect(result.clips[1]?.motion?.zoom[0]).toEqual({ t: 0, v: 1.5 });
});
it('invalidates render identity for every render-bearing change but keeps project rename harmless', () => {
  const p = { ...newProject('test', ''), clips: [clip('a')] };
  expect(renderIdentity({ ...p, name: 'rename', updatedAt: 'later' })).toBe(renderIdentity(p));
  const reordered = {
    ...p,
    clips: p.clips.map(
      (c) => Object.fromEntries(Object.entries(c).reverse()) as unknown as EditClip,
    ),
  };
  expect(renderIdentity(reordered)).toBe(renderIdentity(p));
  expect(renderIdentity({ ...p, clips: [{ ...(p.clips[0] as EditClip), speed: 2 }] })).not.toBe(
    renderIdentity(p),
  );
  expect(renderIdentity({ ...p, output: { ...p.output, noAudio: true } })).not.toBe(
    renderIdentity(p),
  );
});
