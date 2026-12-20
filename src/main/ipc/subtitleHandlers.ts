import type { InvokeChannel, InvokeContract } from '../../shared/contracts/ipc';
import type { IpcDeps } from './registerIpc';
import { AppError } from '../services/AppError';

type Channel = Extract<
  InvokeChannel,
  `translator:${string}` | `subtitles:online.${string}` | 'player:dualCaption'
>;
type Handlers = {
  [C in Channel]: (
    request: InvokeContract[C]['request'],
  ) => InvokeContract[C]['response'] | Promise<InvokeContract[C]['response']>;
};

/** Operations only: authorization and schema enforcement stay in the central IPC boundary. */
export function subtitleHandlers(deps: IpcDeps): Handlers {
  const { services: s } = deps;
  return {
    'translator:status': () => s.translator.status(),
    'translator:configure': (request) => s.translator.configure(request),
    'translator:translate': (request) => s.translator.translate(request),
    'player:dualCaption': ({ itemId, mediaSession, ...frame }) => {
      if (s.player.status().mediaSession !== mediaSession)
        throw new AppError(
          'INVALID_STATE',
          '재생 영상이 변경되어 이전 자막 배치를 적용하지 않았습니다.',
        );
      const expected = s.player.resolveOnlineSubtitleTarget(itemId);
      return s.player.setDualCaption(itemId, expected, frame);
    },
    'subtitles:online.status': () => s.onlineSubtitles.provider.status(),
    'subtitles:online.configure': (request) => s.onlineSubtitles.provider.configure(request),
    'subtitles:online.search': ({ itemId, query, language }) =>
      s.onlineSubtitles.search(itemId, query, language),
    'subtitles:online.download': ({ itemId, candidateId, target, saveBesideVideo }) =>
      s.onlineSubtitles.download(itemId, candidateId, target, saveBesideVideo),
    'subtitles:online.apply': ({ itemId, subtitleId, target }) =>
      s.onlineSubtitles.apply(itemId, subtitleId, target),
    'subtitles:online.saved': ({ itemId }) => s.onlineSubtitles.saved(itemId),
    'subtitles:online.saveSidecar': ({ itemId, subtitleId }) =>
      s.onlineSubtitles.saveSidecar(itemId, subtitleId),
  };
}
