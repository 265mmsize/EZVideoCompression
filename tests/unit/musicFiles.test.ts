import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { MusicFiles } from '../../src/main/services/MusicFiles';
import {
  MediaTokenRegistry,
  tokenFromUrl,
} from '../../src/main/services/library/MediaTokenRegistry';
import type { NextPlayerService } from '../../src/main/services/NextPlayerService';

let work = '';
afterEach(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true });
});
function setup() {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'music-files-'));
  const file = path.join(work, 'original.wav');
  fs.writeFileSync(file, 'synthetic test input');
  const tokens = new MediaTokenRegistry();
  const open = vi.fn();
  return {
    file,
    tokens,
    open,
    music: new MusicFiles(tokens, { open } as unknown as NextPlayerService),
  };
}
it('uses opaque read-only tracks, bounds the playlist and revokes old capabilities', () => {
  const { file, tokens, music } = setup();
  const original = fs.readFileSync(file);
  const selected = music.select([file, file], () => {});
  expect(selected).toHaveLength(1);
  const track = selected[0];
  if (!track) throw Error('Track missing');
  expect(JSON.stringify(selected)).not.toContain(work);
  const token = tokenFromUrl(track.url);
  if (!token) throw Error('Token missing');
  expect(tokens.resolve(token)?.path).toBe(file);
  expect(() =>
    music.select(
      Array.from({ length: 201 }, () => file),
      () => {},
    ),
  ).toThrow();
  music.clear();
  expect(tokens.resolve(token)).toBeNull();
  expect(() => music.native(track.id, () => {})).toThrow();
  expect(fs.readFileSync(file)).toEqual(original);
});
it('rejects non-audio input and cancelled selection without replacing an existing list', () => {
  const { file, tokens, music } = setup();
  music.select([file], () => {});
  const image = path.join(work, 'private.txt');
  fs.writeFileSync(image, 'private');
  expect(() => music.select([image], () => {})).toThrow();
  expect(() =>
    music.select([file], () => {
      throw Error('locked');
    }),
  ).toThrow('locked');
  expect(tokens.size).toBe(1);
});
it('verifies that a native audio source still matches the selected file', async () => {
  const { file, music, open } = setup();
  const track = music.select([file], () => {})[0];
  if (!track) throw Error('Track missing');
  await music.native(track.id, () => {});
  expect(open).toHaveBeenCalledWith(`music:${track.id}`, file, false, expect.any(Function));
  fs.appendFileSync(file, 'changed');
  expect(() => music.native(track.id, () => {})).toThrow();
});

it('allows only exact public direct radio audio endpoints', async () => {
  const { isDspRadioStream } = await import('../../src/shared/music');
  expect(isDspRadioStream('https://ice5.somafm.com/groovesalad-128-mp3')).toBe(true);
  for (const url of [
    'https://ice5.somafm.com/other',
    'https://ice5.somafm.com/groovesalad-128-mp3?token=secret',
    'http://ice5.somafm.com/groovesalad-128-mp3',
    'https://192.168.1.1/radio',
  ])
    expect(isDspRadioStream(url)).toBe(false);
});

it('recursively appends music while preserving existing IDs, capabilities and the original files', async () => {
  const { file, tokens, music } = setup();
  const original = music.select([file], () => {})[0]!;
  fs.mkdirSync(path.join(work, 'album', 'disc2'), { recursive: true });
  fs.writeFileSync(path.join(work, 'album', '02.mp3'), 'music');
  fs.writeFileSync(path.join(work, 'album', 'disc2', '01.FLAC'), 'music');
  fs.writeFileSync(path.join(work, 'album', 'disc2', 'ignore.txt'), 'private');
  const result = await music.addFolder(work, () => {});
  expect(result.added).toBe(2);
  expect(result.tracks).toHaveLength(3);
  expect(result.tracks[0]).toEqual(original);
  expect(tokens.resolve(tokenFromUrl(original.url)!)?.path).toBe(file);
  expect((await music.addFolder(work, () => {})).added).toBe(0);
  expect(fs.readFileSync(file, 'utf8')).toBe('synthetic test input');
});
it('keeps the previous playlist when scanning is cancelled or access is revoked', async () => {
  const { file, music, tokens } = setup();
  const track = music.select([file], () => {})[0]!;
  const scanning = music.addFolder(work, () => {});
  music.cancel();
  await expect(scanning).rejects.toMatchObject({ code: 'CANCELLED' });
  await expect(
    music.addFolder(work, () => {
      throw Error('locked');
    }),
  ).rejects.toThrow('locked');
  expect(tokens.size).toBe(1);
  expect(tokens.resolve(tokenFromUrl(track.url)!)).not.toBeNull();
});
it('does not follow directory junctions out of the selected music folder', async () => {
  const { music } = setup();
  const selected = path.join(work, 'selected'),
    outside = path.join(work, 'outside');
  fs.mkdirSync(selected);
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'secret.mp3'), 'private');
  fs.symlinkSync(
    outside,
    path.join(selected, 'shortcut'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  expect((await music.addFolder(selected, () => {})).tracks).toHaveLength(0);
});
