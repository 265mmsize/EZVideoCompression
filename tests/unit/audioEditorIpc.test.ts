import { expect, it, vi } from 'vitest';
import { audioEditorHandlers } from '../../src/main/ipc/audioEditorHandlers';
import type { IpcDeps, DialogPort } from '../../src/main/ipc/registerIpc';
import { invokeSchemas } from '../../src/shared/schemas/ipc.schemas';

it('resolves registered NAS audio and video through existing boundary checks', async () => {
  const open = vi.fn(async () => ({ id: 'source', name: 'fixture', tracks: [] }));
  const audio = vi.fn(async () => 'verified-audio'),
    video = vi.fn(async () => 'verified-video');
  const verify = vi.fn();
  const handlers = audioEditorHandlers(
    { services: { audioEditor: { open }, nas: { audio, video } } } as unknown as IpcDeps,
    {} as DialogPort,
    () => verify,
  );
  await handlers['audioEdit:nas.open']({ id: 'registered', relativePath: 'album\\track.flac' });
  expect(audio).toHaveBeenCalledWith('registered', 'album\\track.flac');
  expect(open).toHaveBeenCalledWith('verified-audio', verify);
  await handlers['audioEdit:nas.open']({ id: 'registered', relativePath: 'movie.mkv' });
  expect(video).toHaveBeenCalledWith('registered', 'movie.mkv');
  expect(open).toHaveBeenCalledWith('verified-video', verify);
  expect(
    invokeSchemas['audioEdit:nas.open'].safeParse({
      id: '9d1f7821-f22f-43a6-82b0-005e40899df4',
      relativePath: '..\\secret.wav',
    }).success,
  ).toBe(false);
});
it('does not open a delayed NAS source after the private access lease expires', async () => {
  let allowed = true;
  const open = vi.fn();
  const handlers = audioEditorHandlers(
    {
      services: {
        audioEditor: { open },
        nas: {
          audio: async () => {
            allowed = false;
            return 'private-file';
          },
        },
      },
    } as unknown as IpcDeps,
    {} as DialogPort,
    () => () => {
      if (!allowed) throw Error('lease expired');
    },
  );
  await expect(
    handlers['audioEdit:nas.open']({ id: 'registered', relativePath: 'song.wav' }),
  ).rejects.toThrow('lease expired');
  expect(open).not.toHaveBeenCalled();
});
