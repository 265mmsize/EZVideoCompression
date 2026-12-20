import type { InvokeChannel, InvokeContract } from '../../shared/contracts/ipc';
import type { IpcDeps, DialogPort } from './registerIpc';

type Channel = Extract<InvokeChannel, `cinema:${string}`>;
type Handlers = {
  [C in Channel]: (
    request: InvokeContract[C]['request'],
  ) => InvokeContract[C]['response'] | Promise<InvokeContract[C]['response']>;
};

/** Operations only: authorization and schema enforcement stay in the central IPC boundary. */
export function cinemaHandlers(deps: IpcDeps, dialogs: DialogPort): Handlers {
  const { services: s } = deps;
  return {
    'cinema:import.start': ({ ids }) => s.cinema.startImport(ids),
    'cinema:import.cancel': () => s.cinema.cancelImport(),
    'cinema:import.status': () => s.cinema.importStatus(),
    'cinema:nas.add': async ({ id }) => {
      const epoch = deps.auth?.epoch;
      const directory = await s.nas.folder(id, '');
      if (epoch !== undefined) deps.auth?.requireEpoch(epoch);
      const existing = s.library
        .listRoots()
        .find((root) => root.path.toLowerCase() === directory.toLowerCase());
      if (existing) {
        s.db.prepare('UPDATE library_roots SET include_subfolders=1 WHERE id=?').run(existing.id);
        s.library.reindex(existing.id);
        return { ...existing, includeSubfolders: true };
      }
      return s.library.addVerifiedRoot(directory, true);
    },
    'cinema:query': (request) => s.cinema.query(request),
    'cinema:get': ({ id }) => s.cinema.get(id),
    'cinema:save': ({ id, info }) => s.cinema.save(id, info),
    'cinema:flags': ({ id, ...patch }) => s.cinema.flags(id, patch),
    'cinema:sidecar': ({ id }) => s.cinema.sidecar(id),
    'cinema:poster': async ({ id }) => {
      const file = await dialogs.pickMoviePoster?.();
      return file ? s.cinema.poster(id, file) : null;
    },
    'cinema:provider.status': () => s.cinema.provider.status(),
    'cinema:provider.configure': ({ enabled, token }) =>
      s.cinema.provider.configure(enabled, token),
    'cinema:search': ({ query }) => s.cinema.provider.search(query),
    'cinema:match': ({ id, movieId }) => s.cinema.applyTmdb(id, movieId),
    'cinema:play': ({ id, resume }) => s.cinema.play(id, resume, s.player),
    'cinema:sync': async ({ rootId }) => {
      const epoch = deps.auth?.epoch;
      const roots = s.library.listRoots().filter((root) => !rootId || root.id === rootId);
      for (const root of roots) {
        const connection = s.nas
          .list()
          .find(
            (n) =>
              root.path.toLowerCase() === n.path.toLowerCase() ||
              root.path.toLowerCase().startsWith(n.path.toLowerCase() + '\\'),
          );
        if (connection) await s.nas.managementRoot(connection.id);
        if (epoch !== undefined) deps.auth?.requireEpoch(epoch);
        s.library.reindex(root.id);
      }
      return { queued: roots.length };
    },
  };
}
