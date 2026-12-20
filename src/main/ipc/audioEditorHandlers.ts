import type { InvokeChannel, InvokeContract } from '../../shared/contracts/ipc';
import { isMusicFile } from '../../shared/music';
import type { IpcDeps, DialogPort } from './registerIpc';
type Channel = Extract<InvokeChannel, `audioEdit:${string}`>;
type Handlers = {
  [C in Channel]: (
    request: InvokeContract[C]['request'],
  ) => InvokeContract[C]['response'] | Promise<InvokeContract[C]['response']>;
};

export function audioEditorHandlers(
  deps: IpcDeps,
  dialogs: DialogPort,
  privateLease: () => () => void,
): Handlers {
  const service = deps.services.audioEditor;
  return {
    'audioEdit:open': async () => {
      const verify = privateLease();
      const file = await dialogs.pickAudioEdit?.();
      verify();
      return file ? service.open(file, verify) : null;
    },
    'audioEdit:nas.open': async ({ id, relativePath }) => {
      const verify = privateLease();
      const file = isMusicFile(relativePath)
        ? await deps.services.nas.audio(id, relativePath)
        : await deps.services.nas.video(id, relativePath);
      verify();
      return service.open(file, verify);
    },
    'audioEdit:waveform': ({ sourceId, trackIndex }) => service.waveform(sourceId, trackIndex),
    'audioEdit:preview': (request) => service.render(request, null),
    'audioEdit:export': async (request) => {
      const verify = privateLease();
      const file = await dialogs.saveAudioEdit?.('audio-edit.wav');
      verify();
      return file ? service.render(request, file) : null;
    },
    'audioEdit:status': ({ id }) => service.status(id),
    'audioEdit:cancel': () => service.cancel(),
  };
}
