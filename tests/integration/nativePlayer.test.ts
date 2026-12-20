import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NativePlayerService } from '../../src/main/services/NativePlayerService';
import { generateAll } from '../fixtures/generate';
import { sha256 } from './hash';

const directory = path.resolve('out/native');
const enabled =
  process.platform === 'win32' && fs.existsSync(path.join(directory, 'PotXPlayer.exe'));
let service: NativePlayerService | undefined;
let work = '';
afterEach(async () => {
  await service?.shutdown();
  if (work) fs.rmSync(work, { recursive: true, force: true });
});
describe.skipIf(!enabled)('real Pot-X process ownership', () => {
  it('waits for first frame, rejects concurrent launch, closes gracefully, recovers after decode error, and shuts down its child', async () => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'potx-process-'));
    const input = path.join(work, '한글 & $(no-shell) 영상.mp4');
    fs.copyFileSync(generateAll()['h264_sdr.mp4'], input);
    const original = sha256(input);
    service = new NativePlayerService({ directory, tempRoot: work, changed: () => {} });
    const player = service;
    const wait = async (predicate: () => boolean): Promise<void> => {
      const until = Date.now() + 10000;
      while (!predicate()) {
        if (Date.now() > until) throw new Error(JSON.stringify(player.status()));
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    };
    await player.open('one', input);
    await wait(() => player.status().playing);
    await expect(player.open('two', input)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect(await player.stop()).toMatchObject({ running: false, playing: false, error: null });
    const corrupt = path.join(work, 'broken.mp4');
    fs.writeFileSync(corrupt, 'not a video');
    await player.open('bad', corrupt);
    await wait(() => !player.status().running);
    expect(player.status().error).toContain('Open local video');
    await player.open('again', input);
    await wait(() => player.status().playing);
    await player.shutdown();
    expect(player.status()).toMatchObject({ running: false, error: null });
    expect(sha256(input)).toBe(original);
    expect(fs.readdirSync(work).filter((name) => name.startsWith('potx-'))).toEqual([]);
  });
});
