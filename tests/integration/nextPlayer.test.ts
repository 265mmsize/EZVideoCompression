import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { NextPlayerService } from '../../src/main/services/NextPlayerService';
import { generateAll } from '../fixtures/generate';
import { sha256 } from './hash';

const directory = path.resolve('out/nextplayer');
const enabled =
  process.platform === 'win32' && fs.existsSync(path.join(directory, 'HongsPlayer.exe'));
let service: NextPlayerService | undefined;
let work = '';
afterEach(async () => {
  await service?.shutdown();
  if (work) fs.rmSync(work, { recursive: true, force: true });
});
describe.skipIf(!enabled)('real VideoSlim / NextPlayer pipe session', () => {
  it('renders video and audio, controls native playback, reuses its window, recovers errors and closes during preferences', async () => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'vslim-nextplayer-'));
    const first = path.join(work, '한글 & $(no-shell) 첫 영상.mp4');
    const second = path.join(work, '다른 영상.mp4');
    execFileSync(process.env['FFMPEG_PATH'] ?? 'ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-stream_loop',
      '19',
      '-i',
      generateAll()['h264_sdr.mp4'],
      '-t',
      '30',
      '-c',
      'copy',
      first,
    ]);
    fs.copyFileSync(first, second);
    const hash = sha256(first);
    service = new NextPlayerService({
      directory,
      dataDir: path.join(work, 'data'),
      changed: () => {},
    });
    const player = service;
    const wait = async (predicate: () => boolean): Promise<void> => {
      const until = Date.now() + 15000;
      while (!predicate()) {
        if (Date.now() > until) throw new Error(JSON.stringify(player.status()));
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    };
    await player.open('first', first);
    await wait(
      () =>
        player.status().state === 'Playing' &&
        player.status().displayedPictures > 0 &&
        player.status().playedAudioBuffers > 0,
    );
    expect(player.status()).toMatchObject({
      itemId: 'first',
      running: true,
      ready: true,
      error: null,
    });
    await player.command({ command: 'playPause' });
    await wait(() => player.status().state === 'Paused');
    await player.command({ command: 'seek', value: 5000 });
    await wait(() => player.status().timeMs >= 4500 && player.status().timeMs <= 6000);
    await player.command({ command: 'rate', value: 1.7 });
    await wait(() => Math.abs(player.status().rate - 1.7) < 0.001);
    await player.command({ command: 'volume', value: 31 });
    await player.command({ command: 'mute', value: true });
    expect(player.status()).toMatchObject({ volume: 31, muted: true });
    await player.open('second', second);
    await wait(() => player.status().itemId === 'second' && player.status().state === 'Playing');
    await player.open('first', first);
    await wait(() => player.status().itemId === 'first' && player.status().state === 'Playing');
    const bad = path.join(work, 'broken.mp4');
    fs.writeFileSync(bad, 'invalid media');
    await expect(player.open('bad', bad)).rejects.toMatchObject({ code: 'PLAYER_FAILED' });
    await player.open('first', first);
    await wait(() => player.status().state === 'Playing' && player.status().itemId === 'first');
    await player.command({ command: 'preferences' });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const start = Date.now();
    await player.close();
    expect(Date.now() - start).toBeLessThan(10000);
    expect(player.status()).toMatchObject({ running: false, ready: false, state: 'Stopped' });
    await player.open('first', first);
    await wait(() => player.status().state === 'Playing');
    await player.shutdown();
    expect(player.status().running).toBe(false);
    expect(sha256(first)).toBe(hash);
  });
});
