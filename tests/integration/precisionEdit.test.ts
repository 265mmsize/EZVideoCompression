import { tokenFromUrl } from '../../src/main/services/library/MediaTokenRegistry';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { createWorkspace, type Workspace } from './helpers';
import { precisionEdit, renderIdentity } from '../../src/shared/precisionEdit';
import type { EditClip, EditRenderProgress } from '../../src/shared/types/domain';

let ws: Workspace, file: string, original: string;
const ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg',
  ffprobe = process.env.FFPROBE_PATH ?? 'ffprobe';
const digest = () => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
beforeAll(async () => {
  ws = createWorkspace('precision-edit-');
  await ws.services.refreshTools();
  file = path.join(ws.inputDir, 'red-blue.mp4');
  execFileSync(
    ffmpeg,
    [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=red:s=96x64:r=30:d=2',
      '-f',
      'lavfi',
      '-i',
      'color=blue:s=96x64:r=30:d=2',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=4:sample_rate=48000',
      '-filter_complex',
      '[0:v][1:v]concat=n=2:v=1:a=0[v]',
      '-map',
      '[v]',
      '-map',
      '2:a',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      file,
    ],
    { windowsHide: true },
  );
  original = digest();
}, 120000);
afterAll(async () => {
  expect(digest()).toBe(original);
  await ws.cleanup();
});
function clip(id: string, start: number, end: number): EditClip {
  return {
    id,
    path: file,
    fileName: 'red-blue.mp4',
    sourceDurationSec: 4,
    sourceWidth: 96,
    sourceHeight: 64,
    hasAudio: true,
    inSec: start,
    outSec: end,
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
  };
}
async function wait(id: string): Promise<EditRenderProgress> {
  for (let n = 0; n < 2400; n++) {
    const progress = ws.events
      .filter((e) => e.channel === 'edit:render.progress')
      .map((e) => e.payload as EditRenderProgress)
      .findLast((e) => e.renderId === id);
    if (progress && progress.status !== 'running') return progress;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw Error('render timeout');
}
function pixel(file: string, t: number): number[] {
  const data = execFileSync(
    ffmpeg,
    [
      '-v',
      'error',
      '-ss',
      String(t),
      '-i',
      file,
      '-frames:v',
      '1',
      '-vf',
      'scale=1:1',
      '-pix_fmt',
      'rgb24',
      '-f',
      'rawvideo',
      '-',
    ],
    { windowsHide: true },
  );
  return [...data];
}
function duration(file: string): number {
  return Number(
    execFileSync(
      ffprobe,
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file],
      { encoding: 'utf8', windowsHide: true },
    ).trim(),
  );
}
it('renders a rolled cut at its new frame boundary and preserves total duration and source bytes', async () => {
  const p = ws.services.videoEdit.create('rolling');
  const clips = [clip(crypto.randomUUID(), 0, 1), clip(crypto.randomUUID(), 2, 3)];
  const first = clips[0];
  if (!first) throw Error('missing clip');
  const result = precisionEdit(clips, first.id, 'roll', 15, 30);
  const saved = ws.services.videoEdit.save({
    ...p,
    clips: result.clips,
    output: { ...p.output, preset: 'veryfast' },
  });
  const rendered = await wait(
    ws.services.videoEdit.render(
      p.id,
      'export',
      { kind: 'suffix', suffix: '-rolled' },
      null,
      crypto.createHash('sha256').update(renderIdentity(saved)).digest('hex'),
    ),
  );
  expect(rendered.status, rendered.error ?? '').toBe('done');
  const output = rendered.outputPath;
  if (!output) throw Error('missing output');
  expect(duration(output)).toBeCloseTo(2, 1);
  expect(pixel(output, 1.25)[0]).toBeGreaterThan(220);
  expect(pixel(output, 1.75)[2]).toBeGreaterThan(220);
}, 120000);
it('renders slipped source content and a range proxy without modifying the saved sequence', async () => {
  const p = ws.services.videoEdit.create('slip'),
    source = clip(crypto.randomUUID(), 1.5, 2.5);
  const edit = precisionEdit([source], source.id, 'slip', 15, 30);
  const saved = ws.services.videoEdit.save({ ...p, clips: edit.clips });
  const rendered = await wait(
    ws.services.videoEdit.render(p.id, 'proxy', null, { startSec: 0.2, endSec: 0.8 }),
  );
  expect(rendered.status, rendered.error ?? '').toBe('done');
  const output = path.join(ws.userData, 'previews', 'edit-' + rendered.renderId + '.mp4');
  expect(fs.existsSync(output)).toBe(true);
  expect(duration(output)).toBeCloseTo(0.6, 1);
  expect(pixel(output, 0.1)[2]).toBeGreaterThan(220);
  expect(ws.services.videoEdit.get(p.id)).toEqual(saved);
}, 120000);

it('rejects a render requested for an older saved sequence before launching FFmpeg', () => {
  const p = ws.services.videoEdit.create('revision');
  const saved = ws.services.videoEdit.save({ ...p, clips: [clip(crypto.randomUUID(), 0, 2)] });
  const revision = crypto.createHash('sha256').update(renderIdentity(saved)).digest('hex');
  ws.services.videoEdit.save({ ...saved, clips: saved.clips.map((c) => ({ ...c, inSec: 0.5 })) });
  const events = ws.events.length;
  expect(() => ws.services.videoEdit.render(p.id, 'proxy', null, null, revision)).toThrow(
    '저장 상태가 변경',
  );
  expect(ws.events.length).toBe(events);
});

it('extracts different adjacent sequence frames instead of rounding both requests to 0.1 seconds', async () => {
  const input = path.join(ws.inputDir, 'moving.mp4');
  execFileSync(
    ffmpeg,
    [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=96x64:r=30:d=1',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      input,
    ],
    { windowsHide: true },
  );
  const a = await ws.services.videoEdit.frame(input, 0),
    b = await ws.services.videoEdit.frame(input, 1 / 30);
  expect(a.url).not.toBe(b.url);
  const first = ws.services.tokens.resolve(tokenFromUrl(a.url) ?? ''),
    second = ws.services.tokens.resolve(tokenFromUrl(b.url) ?? '');
  if (!first || !second) throw Error('missing frame capabilities');
  expect(fs.readFileSync(first.path).equals(fs.readFileSync(second.path))).toBe(false);
}, 30000);
