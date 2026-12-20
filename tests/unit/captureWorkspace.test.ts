import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  clipboard: { write: vi.fn() },
  ClipboardItem: vi.fn(),
  nativeImage: {
    createFromPath: () => ({ resize: () => ({ toDataURL: () => 'data:image/png;base64,AA==' }) }),
  },
}));
import { CaptureWorkspaceService } from '../../src/main/services/image/CaptureWorkspaceService';
import type { ImageEditService } from '../../src/main/services/image/ImageEditService';
import { captureSettingsSchema } from '../../src/shared/capture';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});
function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'capture-unit-'));
  roots.push(root);
  const service = new CaptureWorkspaceService({
    dir: path.join(root, 'private'),
    images: {} as ImageEditService,
    canAccess: () => true,
    epoch: () => 0,
    pickFolder: async () => null,
    shortcut: () => false,
  });
  return { root, service };
}
async function add(service: CaptureWorkspaceService) {
  const file = path.join(service.rawDir, `capture-${randomUUID()}.png`);
  fs.writeFileSync(file, 'fixture');
  await service.add({ path: file, width: 10, height: 10, sizeBytes: 7 });
  return (await service.command({ action: 'list' })).entries[0];
}
describe('capture file ownership and bounded history', () => {
  it('retains pinned captures across pruning, enforces five pins, and leaves external originals intact', async () => {
    const { root, service } = setup(),
      original = path.join(root, 'original.png');
    fs.writeFileSync(original, 'original');
    const settings = captureSettingsSchema.parse({ limit: 5 });
    await service.command({ action: 'settings', settings });
    for (let i = 0; i < 5; i++) {
      const entry = await add(service);
      if (!entry) throw Error('missing entry');
      await service.command({ action: 'pin', id: entry.id, pinned: true });
    }
    const sixth = await add(service);
    if (!sixth) throw Error('missing entry');
    await expect(service.command({ action: 'pin', id: sixth.id, pinned: true })).rejects.toThrow();
    for (let i = 0; i < 9; i++) await add(service);
    const state = await service.command({ action: 'list' });
    expect(state.entries.filter((e) => e.pinned)).toHaveLength(5);
    expect(state.entries).toHaveLength(10);
    expect(fs.readFileSync(original, 'utf8')).toBe('original');
    await service.command({ action: 'remove', ids: state.entries.map((e) => e.id) });
    expect(fs.readFileSync(original, 'utf8')).toBe('original');
  });
  it('preserves raw files and a recovery copy when metadata is damaged', () => {
    const { root, service } = setup();
    const file = path.join(service.rawDir, `capture-${randomUUID()}.png`);
    fs.writeFileSync(file, 'do not lose');
    fs.writeFileSync(path.join(root, 'private', 'workspace.json'), '{damaged');
    new CaptureWorkspaceService({
      dir: path.join(root, 'private'),
      images: {} as ImageEditService,
      canAccess: () => true,
      epoch: () => 0,
      pickFolder: async () => null,
      shortcut: () => false,
    });
    expect(fs.readFileSync(file, 'utf8')).toBe('do not lose');
    expect(
      fs.readdirSync(path.join(root, 'private')).some((n) => n.startsWith('workspace-corrupt-')),
    ).toBe(true);
  });
  it('rejects workspace operations while locked', async () => {
    const { root } = setup();
    const locked = new CaptureWorkspaceService({
      dir: path.join(root, 'locked'),
      images: {} as ImageEditService,
      canAccess: () => false,
      epoch: () => 1,
      pickFolder: async () => null,
      shortcut: () => false,
    });
    await expect(locked.command({ action: 'list' })).rejects.toThrow();
  });
});
