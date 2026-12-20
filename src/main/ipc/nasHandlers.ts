import type { InvokeChannel, InvokeContract } from '../../shared/contracts/ipc';
import type { IpcDeps, DialogPort } from './registerIpc';
import { AppError } from '../services/AppError';
import { shell, clipboard } from 'electron';
type Channel = Extract<InvokeChannel, `nas:${string}`>;
type Handlers = {
  [C in Channel]: (
    request: InvokeContract[C]['request'],
  ) => InvokeContract[C]['response'] | Promise<InvokeContract[C]['response']>;
};

/** Operations only: authorization and schema enforcement stay in the central IPC boundary. */
export function nasHandlers(
  deps: IpcDeps,
  dialogs: DialogPort,
  privateLease: () => () => void,
): Handlers {
  const { services: s } = deps;
  return {
    'nas:list': () => s.nas.list(),
    'nas:directory': ({ id, relativePath, offset, foldersOnly }) =>
      s.nasFiles.directory(id, relativePath, offset, foldersOnly),
    'nas:files.start': (request) => s.nasFiles.start(request),
    'nas:files.tasks': () => s.nasFiles.tasks(),
    'nas:files.cancel': ({ id }) => s.nasFiles.cancel(id),
    'nas:files.trash': ({ id }) => s.nasFiles.trash(id),
    'nas:files.upload': async ({ id, parent }) => {
      const verify = privateLease();
      const files = await dialogs.pickNasFiles?.();
      verify();
      return files?.length ? s.nasFiles.upload(id, parent, files) : null;
    },
    'nas:files.download': async ({ id, paths }) => {
      const verify = privateLease();
      const folder = await (dialogs.pickNasDestination ?? dialogs.pickFolder)();
      verify();
      return folder ? s.nasFiles.download(id, paths, folder) : null;
    },
    'nas:files.copyPath': async ({ id, paths }) => {
      const epoch = deps.auth?.epoch;
      const text = await s.nasFiles.clipboardPaths(id, paths);
      if (epoch !== undefined) deps.auth?.requireEpoch(epoch);
      await clipboard.writeText(text);
      return { copied: true };
    },
    'nas:files.explorer': async ({ id, relativePath }) => {
      const epoch = deps.auth?.epoch;
      const target = await s.nasFiles.externalTarget(id, relativePath);
      if (epoch !== undefined) deps.auth?.requireEpoch(epoch);
      if (target.directory) {
        const error = await shell.openPath(target.path);
        if (error) throw new AppError('INVALID_STATE', 'Windows 탐색기를 열지 못했습니다.');
      } else shell.showItemInFolder(target.path);
      return { opened: true };
    },
    'nas:credentials.status': ({ id }) => s.nas.credentialStatus(id),
    'nas:credentials.save': ({ id, username, password }) =>
      s.nas.saveCredentials(id, username, password),
    'nas:credentials.remove': ({ id }) => s.nas.removeCredentials(id),
    'nas:save': ({ name, path }) => s.nas.save(name, path),
    'nas:remove': ({ id }) => ({ removed: s.nas.remove(id) }),
    'nas:browse': ({ id, relativePath, offset }) => s.nas.browse(id, relativePath, offset),
    'nas:play': async ({ id, relativePath }) => {
      const verify = privateLease();
      const ticket = s.player.reserve(verify);
      const file = await s.nas.video(id, relativePath);
      verify();
      return s.player.open(`nas:${id}`, file, true, verify, ticket);
    },
    'nas:addLibrary': async ({ id, relativePath, includeSubfolders }) => {
      const verify = privateLease();
      const folder = await s.nas.folder(id, relativePath);
      verify();
      return s.library.addVerifiedRoot(folder, includeSubfolders);
    },
    'nas:explorer': async ({ id }) => {
      const verify = privateLease();
      const target = await s.nas.explorerPath(id);
      verify();
      const error = await shell.openPath(target);
      if (error)
        throw new AppError(
          'INVALID_STATE',
          'Windows 탐색기에서 NAS를 열지 못했습니다. 경로와 연결 상태를 확인하세요.',
        );
      return { opened: true };
    },
  };
}
