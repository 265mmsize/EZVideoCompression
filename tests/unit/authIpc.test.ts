import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { IpcMainInvokeEvent } from 'electron';
import { clipboard, shell } from 'electron';
import type { AppServices } from '../../src/main/container';
import type { IpcResult } from '../../src/shared/contracts/ipc';
import { PlaybackCoordinator } from '../../src/main/services/PlaybackCoordinator';
import type { PlaybackTicket } from '../../src/main/services/PlaybackCoordinator';
import { AuthService } from '../../src/main/services/AuthService';
import { registerIpc, type DialogPort } from '../../src/main/ipc/registerIpc';

const { handlers } = vi.hoisted(() => ({
  handlers: new Map<
    string,
    (event: IpcMainInvokeEvent, raw?: unknown) => Promise<IpcResult<unknown>>
  >(),
}));
vi.mock('electron', () => ({
  ipcMain: {
    removeHandler: vi.fn(),
    handle: (channel: string, handler: typeof handlers extends Map<string, infer H> ? H : never) =>
      handlers.set(channel, handler),
  },
  shell: { openExternal: vi.fn(), openPath: vi.fn(async () => ''), showItemInFolder: vi.fn() },
  clipboard: { readText: vi.fn() },
}));
let work = '';
afterEach(() => {
  handlers.clear();
  if (work) fs.rmSync(work, { recursive: true, force: true });
});
async function setup(
  source: () => Promise<never[]>,
  overrides: Partial<AppServices> = {},
): Promise<AuthService> {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'vslim-auth-ipc-'));
  const auth = new AuthService(path.join(work, 'lock.json'));
  await auth.configure('', 'primary-test', 'cover-test');
  registerIpc({
    auth,
    trustedSender: (event) => event === trusted,
    services: { logger: { warn: vi.fn() }, ...overrides } as unknown as AppServices,
    dialogs: {} as DialogPort,
    windowCtl: { setAlwaysOnTop: () => false },
    capture: { sources: source, take: vi.fn(), workspace: vi.fn() },
    appVersion: 'test',
    isPackaged: false,
  });
  return auth;
}
const trusted = {} as IpcMainInvokeEvent;
it.each(['new-source', 'close'] as const)(
  'cancels a slow NAS preparation after %s',
  async (action) => {
    const queue = new PlaybackCoordinator();
    let release!: (file: string) => void;
    const opened: string[] = [];
    const itemId = '8dc76275-448f-4ab5-8257-b8e5edac78c8';
    await setup(async () => [], {
      nas: {
        video: () =>
          new Promise<string>((resolve) => {
            release = resolve;
          }),
      },
      library: { get: () => ({ kind: 'video', missing: false, path: 'C:\\fixture.mp4' }) },
      player: {
        reserve: (verify: () => void) => queue.begin(verify),
        open: (
          id: string,
          _path: string,
          _canonical = false,
          verify = () => {},
          ticket: PlaybackTicket = queue.begin(verify),
        ) =>
          ticket.commit(async () => {
            opened.push(id);
            return {};
          }),
        close: () => {
          queue.cancel();
          return {};
        },
      },
    } as unknown as Partial<AppServices>);
    const old = handlers.get('nas:play')!(trusted, { id: itemId, relativePath: 'slow.mp4' });
    const result =
      action === 'close'
        ? await handlers.get('player:close')!(trusted)
        : await handlers.get('player:open')!(trusted, { itemId });
    expect(result.ok).toBe(true);
    release('C:\\slow.mp4');
    expect(await old).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
    expect(opened).toEqual(action === 'close' ? [] : [itemId]);
  },
);
it('does not start a delayed NAS playback request after locking and re-unlocking', async () => {
  let release!: (file: string) => void;
  const video = vi.fn(
    () =>
      new Promise<string>((resolve) => {
        release = resolve;
      }),
  );
  const open = vi.fn(async () => ({}));
  const auth = await setup(async () => [], {
    nas: { video },
    player: { open, reserve: () => new PlaybackCoordinator().begin() },
  } as unknown as Partial<AppServices>);
  const pending = handlers.get('nas:play')!(trusted, {
    id: '8dc76275-448f-4ab5-8257-b8e5edac78c8',
    relativePath: 'movie.mp4',
  });
  expect(video).toHaveBeenCalledOnce();
  auth.lock();
  await auth.unlock('primary-test');
  release('C:\\private\\movie.mp4');
  expect(await pending).toMatchObject({ ok: false, error: { code: 'AUTH_REQUIRED' } });
  expect(open).not.toHaveBeenCalled();
});
it.each(['nas:explorer', 'nas:addLibrary'] as const)(
  'revokes delayed %s side effects across authentication epochs',
  async (channel) => {
    let release!: (file: string) => void;
    const lookup = () =>
      new Promise<string>((resolve) => {
        release = resolve;
      });
    const add = vi.fn(() => ({}));
    const external = vi.spyOn(shell, 'openPath').mockClear();
    const auth = await setup(async () => [], {
      nas: { explorerPath: lookup, folder: lookup },
      library: { addVerifiedRoot: add },
    } as unknown as Partial<AppServices>);
    const response = handlers.get(channel)!(trusted, {
      id: '8dc76275-448f-4ab5-8257-b8e5edac78c8',
      ...(channel === 'nas:addLibrary' ? { relativePath: '', includeSubfolders: false } : {}),
    });
    auth.lock();
    await auth.unlock('primary-test');
    release('C:\\private');
    expect(await response).toMatchObject({ ok: false, error: { code: 'AUTH_REQUIRED' } });
    expect(add).not.toHaveBeenCalled();
    expect(external).not.toHaveBeenCalled();
  },
);
it('rejects unknown senders and cover requests before calling private services', async () => {
  const source = vi.fn(async () => [] as never[]);
  const auth = await setup(source);
  expect(await handlers.get('capture:sources')!({} as IpcMainInvokeEvent)).toMatchObject({
    ok: false,
    error: { code: 'AUTH_REQUIRED' },
  });
  auth.lock();
  await auth.unlock('cover-test');
  expect(await handlers.get('capture:sources')!(trusted)).toMatchObject({
    ok: false,
    error: { code: 'AUTH_REQUIRED' },
  });
  expect(source).not.toHaveBeenCalled();
  expect(
    await handlers.get('audioEdit:status')!(trusted, {
      id: '9d1f7821-f22f-43a6-82b0-005e40899df4',
    }),
  ).toMatchObject({ ok: false, error: { code: 'AUTH_REQUIRED' } });
  expect(await handlers.get('youtube:clipboardUrl')!(trusted)).toMatchObject({
    ok: false,
    error: { code: 'AUTH_REQUIRED' },
  });
});
it.each(['resolve', 'reject'])(
  'redacts a delayed private %s after lock and re-unlock',
  async (mode) => {
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const auth = await setup(async () => {
      await wait;
      if (mode === 'reject') throw new Error('private-video.mp4');
      return [];
    });
    const response = handlers.get('capture:sources')!(trusted);
    auth.lock();
    await auth.unlock('primary-test');
    release();
    const result = await response;
    expect(result).toMatchObject({ ok: false, error: { code: 'AUTH_REQUIRED', detail: null } });
    expect(JSON.stringify(result)).not.toContain('private-video');
  },
);

it('returns only a canonical YouTube URL from the clipboard and rejects unrelated text', async () => {
  await setup(async () => []);
  const read = vi.spyOn(clipboard, 'readText');
  read.mockResolvedValue(' https://youtu.be/dQw4w9WgXcQ?t=42&si=tracking ');
  expect(await handlers.get('youtube:clipboardUrl')!(trusted)).toEqual({
    ok: true,
    data: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s',
  });
  for (const input of [
    'private clipboard contents',
    'https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ',
    'x'.repeat(4097),
  ]) {
    read.mockResolvedValue(input);
    expect(await handlers.get('youtube:clipboardUrl')!(trusted)).toEqual({ ok: true, data: null });
  }
  read.mockClear();
  expect(await handlers.get('youtube:clipboardUrl')!({} as IpcMainInvokeEvent)).toMatchObject({
    ok: false,
    error: { code: 'AUTH_REQUIRED' },
  });
  expect(read).not.toHaveBeenCalled();
});

it('discards a delayed clipboard read after locking and reopening the workspace', async () => {
  const auth = await setup(async () => []);
  let finish!: (value: string) => void;
  vi.spyOn(clipboard, 'readText').mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const pending = handlers.get('youtube:clipboardUrl')!(trusted);
  auth.lock();
  await auth.unlock('primary-test');
  finish('https://youtu.be/dQw4w9WgXcQ');
  expect(await pending).toMatchObject({ ok: false, error: { code: 'AUTH_REQUIRED' } });
});
