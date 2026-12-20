import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NativePlayerService } from '../../src/main/services/NativePlayerService';
import { invokeSchemas } from '../../src/shared/schemas/ipc.schemas';

const work: string[] = [];
afterEach(() => {
  for (const dir of work.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
describe('native player trust boundary and availability', () => {
  it('requires the executable and all direct runtime DLLs, and refuses unsupported platforms', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'potx-status-'));
    work.push(dir);
    const service = new NativePlayerService({
      directory: dir,
      tempRoot: dir,
      platform: 'win32',
      changed: () => {},
    });
    expect(service.status().available).toBe(false);
    await expect(service.open('item', path.join(dir, 'input.mp4'))).rejects.toMatchObject({
      code: 'NATIVE_PLAYER_FAILED',
    });
    for (const name of [
      'PotXPlayer.exe',
      'avcodec-62.dll',
      'avformat-62.dll',
      'avutil-60.dll',
      'swscale-9.dll',
    ])
      fs.writeFileSync(path.join(dir, name), 'fixture');
    expect(service.status()).toMatchObject({ available: true, running: false, playing: false });
    const other = new NativePlayerService({
      directory: dir,
      tempRoot: dir,
      platform: 'linux',
      changed: () => {},
    });
    expect(other.status().available).toBe(false);
    await service.shutdown();
    await expect(service.open('item', path.join(dir, 'input.mp4'))).rejects.toMatchObject({
      code: 'INVALID_STATE',
    });
  });
  it('accepts only a library item ID, rejecting executable/path/argument injection', () => {
    const itemId = '12345678-1234-1234-1234-123456789abc';
    expect(invokeSchemas['native:open'].safeParse({ itemId }).success).toBe(true);
    for (const payload of [
      { itemId: '../file' },
      { itemId, path: 'C:/other.mp4' },
      { itemId, args: ['--snapshot', 'source.mp4'] },
      { itemId, executable: 'cmd.exe' },
    ]) {
      expect(invokeSchemas['native:open'].safeParse(payload).success).toBe(false);
    }
  });
});
