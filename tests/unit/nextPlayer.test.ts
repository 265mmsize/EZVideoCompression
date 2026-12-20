import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NextPlayerService } from '../../src/main/services/NextPlayerService';
import { invokeSchemas } from '../../src/shared/schemas/ipc.schemas';

let work = '';
afterEach(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true });
});
describe('integrated NextPlayer trust boundary', () => {
  it('requires the complete managed/native runtime and rejects non-Windows launch', async () => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'vslim-player-availability-'));
    const options = {
      directory: work,
      dataDir: path.join(work, 'data'),
      platform: 'win32',
      changed: () => {},
    };
    const player = new NextPlayerService(options);
    expect(player.status().available).toBe(false);
    for (const name of [
      'HongsPlayer.exe',
      'HongsPlayer.dll',
      'coreclr.dll',
      'libvlc/win-x64/libvlc.dll',
      'libvlc/win-x64/libvlccore.dll',
      'tools/ffmpeg/ffmpeg.exe',
      'tools/ffmpeg/ffprobe.exe',
    ]) {
      fs.mkdirSync(path.dirname(path.join(work, name)), { recursive: true });
      fs.writeFileSync(path.join(work, name), 'fixture');
    }
    expect(player.status().available).toBe(true);
    expect(new NextPlayerService({ ...options, platform: 'linux' }).status().available).toBe(false);
    await player.shutdown();
    await expect(player.open('id', path.join(work, 'missing.mp4'))).rejects.toMatchObject({
      code: 'INVALID_STATE',
    });
  });
  it('uses the shared packaged FFmpeg pair without requiring a duplicate player copy', () => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'vslim-player-shared-tools-'));
    const directory = path.join(work, 'resources/nextplayer');
    for (const name of [
      'HongsPlayer.exe',
      'HongsPlayer.dll',
      'coreclr.dll',
      'libvlc/win-x64/libvlc.dll',
      'libvlc/win-x64/libvlccore.dll',
    ]) {
      fs.mkdirSync(path.dirname(path.join(directory, name)), { recursive: true });
      fs.writeFileSync(path.join(directory, name), 'fixture');
    }
    const player = new NextPlayerService({
      directory,
      dataDir: path.join(work, 'data'),
      platform: 'win32',
      changed: () => {},
    });
    expect(player.status().available).toBe(false);
    const tools = path.join(work, 'resources/binaries/win32-x64');
    fs.mkdirSync(tools, { recursive: true });
    fs.writeFileSync(path.join(tools, 'ffmpeg.exe'), 'fixture');
    expect(player.status().available).toBe(false);
    fs.writeFileSync(path.join(tools, 'ffprobe.exe'), 'fixture');
    expect(player.status().available).toBe(true);
    fs.unlinkSync(path.join(tools, 'ffmpeg.exe'));
    expect(player.status().available).toBe(false);
  });
  it('permits only library IDs and bounded commands, never renderer paths or executables', () => {
    const itemId = '12345678-1234-1234-1234-123456789abc';
    expect(invokeSchemas['player:open'].safeParse({ itemId }).success).toBe(true);
    for (const payload of [
      { itemId, path: 'C:/other.mp4' },
      { itemId, executable: 'cmd.exe' },
      { itemId: '../media' },
    ])
      expect(invokeSchemas['player:open'].safeParse(payload).success).toBe(false);
    for (const payload of [
      { command: 'seek', value: -1 },
      { command: 'rate', value: 1.25 },
      { command: 'volume', value: 101 },
      { command: 'mute', value: 1 },
      { command: 'close' },
      { command: 'preferences', path: 'C:/other.exe' },
    ])
      expect(invokeSchemas['player:command'].safeParse(payload).success).toBe(false);
    for (const payload of [
      { command: 'rate', value: 0.1 },
      { command: 'rate', value: 4 },
      { command: 'preferences' },
      { command: 'seek', value: 90000123 },
      { command: 'mute', value: true },
    ])
      expect(invokeSchemas['player:command'].safeParse(payload).success).toBe(true);
  });
});
