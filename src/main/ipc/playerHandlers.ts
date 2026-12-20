import type { InvokeChannel, InvokeContract } from '../../shared/contracts/ipc';
import type { IpcDeps } from './registerIpc';
import { AppError } from '../services/AppError';

type Channel = Exclude<
  Extract<InvokeChannel, `player:${string}` | `native:${string}`>,
  'player:dualCaption'
>;
type Handlers = {
  [C in Channel]: (
    request: InvokeContract[C]['request'],
  ) => InvokeContract[C]['response'] | Promise<InvokeContract[C]['response']>;
};

/** Operations only: authorization and schema enforcement stay in the central IPC boundary. */
export function playerHandlers(deps: IpcDeps): Handlers {
  const { services: s } = deps;
  return {
    'player:dsp': (settings) => s.player.setDsp(settings),
    'player:status': () => s.player.status(),
    'player:open': ({ itemId }) => {
      const item = s.library.get(itemId);
      if (item.kind !== 'video') throw new AppError('INVALID_REQUEST', '영상 항목을 선택하세요.');
      if (item.missing) throw new AppError('INPUT_MISSING');
      return s.player.open(itemId, item.path);
    },
    'player:command': (command) => s.player.command(command),
    'player:close': () => s.player.close(),
    'native:status': () => s.nativePlayer.status(),
    'native:open': ({ itemId }) => {
      const item = s.library.get(itemId);
      if (item.kind !== 'video')
        throw new AppError('INVALID_REQUEST', '영상 항목만 Pot-X로 열 수 있습니다.');
      if (item.missing) throw new AppError('INPUT_MISSING');
      return s.nativePlayer.open(itemId, item.path);
    },
    'native:stop': () => s.nativePlayer.stop(),
  };
}
