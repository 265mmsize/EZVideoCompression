import type { InvokeChannel, InvokeContract } from '../../shared/contracts/ipc';
import type { AppServices } from '../container';

type PlexChannel = Extract<InvokeChannel, `plex:${string}`>;
type PlexHandlers = {
  [C in PlexChannel]: (
    request: InvokeContract[C]['request'],
  ) => InvokeContract[C]['response'] | Promise<InvokeContract[C]['response']>;
};

/** Domain operations only. Sender, schema and authorization checks remain in registerIpc. */
export function plexHandlers(service: AppServices['plex']): PlexHandlers {
  return {
    'plex:status': () => service.status(),
    'plex:configure': (request) => service.configure(request),
    'plex:sections': ({ context }) => service.sections(context),
    'plex:list': (request) => service.list(request),
    'plex:poster': ({ context, itemId }) => service.poster(context, itemId),
    'plex:play': ({ context, itemId, resume }) => service.play(context, itemId, resume),
    'plex:watched': async ({ context, itemId, watched }) => {
      await service.watched(context, itemId, watched);
      return { updated: true };
    },
  };
}
