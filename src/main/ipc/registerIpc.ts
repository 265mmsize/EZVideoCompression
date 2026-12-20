import { audioEditorHandlers } from './audioEditorHandlers';
import type { MusicFiles } from '../services/MusicFiles';
import type { OnlineBrowserCommand, OnlineBrowserStatus } from '../../shared/onlineBrowser';
/**
 * IPC 핸들러 등록.
 *
 * 모든 요청은 1) 채널 존재 확인 2) zod 스키마 검증 3) 핸들러 실행 순서로 처리한다.
 * 예외는 AppError 로 바뀌어 { ok:false, error } 형태로 렌더러에 돌아간다. 원시 예외를 노출하지 않는다.
 */
import fs from 'node:fs';
import { ipcMain, shell, clipboard, type IpcMainInvokeEvent } from 'electron';
import {
  CHANNEL_NAMES,
  type InvokeChannel,
  type InvokeContract,
  type IpcResult,
} from '../../shared/contracts/ipc';
import { invokeSchemas, kcpFileSchema } from '../../shared/schemas/ipc.schemas';
import type { AppServices } from '../container';
import { AppError } from '../services/AppError';
import type { AuthService } from '../services/AuthService';
import { parseYouTubeUrl, watchUrl } from '../../shared/youtube';
import { toView } from '../repositories/JobRepository';
import { loadSubtitlesFor } from '../services/library/LibrarySubtitles';
import { plexHandlers } from './plexHandlers';
import { playerHandlers } from './playerHandlers';
import { nasHandlers } from './nasHandlers';
import { cinemaHandlers } from './cinemaHandlers';
import { subtitleHandlers } from './subtitleHandlers';

/** 파일/폴더 대화상자와 저장 대화상자는 창 의존이므로 주입받는다 */
export interface DialogPort {
  pickAudioEdit?: () => Promise<string | null>;
  saveAudioEdit?: (name: string) => Promise<string | null>;
  pickMusicFolder?: () => Promise<string | null>;
  pickMusicFiles?: () => Promise<string[] | null>;
  pickMoviePoster?: () => Promise<string | null>;
  pickNasFiles?: () => Promise<string[] | null>;
  pickNasDestination?: () => Promise<string | null>;
  /** 뷰어: 이미지 또는 ZIP/CBZ 한 개 */
  pickViewerFile: () => Promise<string | null>;
  pickSubtitleFile: () => Promise<string | null>;
  pickViewerFolder: () => Promise<string | null>;
  /** .kcp 프로젝트 파일 저장 위치 */
  saveKcp: (defaultName: string) => Promise<string | null>;
  openKcp: () => Promise<string | null>;
  pickFiles: () => Promise<string[] | null>;
  pickFolder: () => Promise<string | null>;
  /** 라이브러리 폴더 선택 (pickFolder 와 같은 대화상자, 제목만 다름) */
  pickLibraryFolder: () => Promise<string | null>;
  saveLogFile: (defaultName: string) => Promise<string | null>;
  /** 편집할 이미지 파일 선택 */
  pickImage: () => Promise<string | null>;
  /** 편집 결과 저장 위치 선택 */
  saveImageAs: (defaultName: string, ext: string) => Promise<string | null>;
  /** 영상 편집기: 클립·음악·워터마크 파일 선택 (여러 개) */
  pickMedia: (kind: 'video' | 'audio' | 'image') => Promise<string[] | null>;
  /** 영상 편집기: 내보내기 위치 선택 */
  saveVideoAs: (defaultName: string, ext: string) => Promise<string | null>;
}

/** 화면 캡처는 Electron 창·desktopCapturer 에 묶이므로 메인 진입점이 주입한다 (테스트에서는 없음) */
export interface CapturePort {
  sources: () => Promise<InvokeContract['capture:sources']['response']>;
  take: (
    sourceId: string,
    delaySec: number,
    hideApp: boolean,
    options?: InvokeContract['capture:take']['request']['options'],
  ) => Promise<InvokeContract['capture:take']['response']>;
  workspace: (command: InvokeContract['capture:workspace']['request']) => Promise<InvokeContract['capture:workspace']['response']>;
}

/** 창 제어 (항상 위). 메인 창이 없으면 아무 일도 하지 않는다. */
export interface WindowPort {
  setAlwaysOnTop: (on: boolean) => boolean;
}

export interface IpcDeps {
  music?: MusicFiles;
  onlineBrowser?: (command: OnlineBrowserCommand) => Promise<OnlineBrowserStatus>;
  auth?: AuthService;
  trustedSender?: (event: IpcMainInvokeEvent, channel: InvokeChannel) => boolean;
  services: AppServices;
  dialogs: DialogPort;
  windowCtl: WindowPort;
  capture: CapturePort | null;
  appVersion: string;
  isPackaged: boolean;
}

type Handler<C extends InvokeChannel> = (
  request: InvokeContract[C]['request'],
) => Promise<InvokeContract[C]['response']> | InvokeContract[C]['response'];

export function registerIpc(deps: IpcDeps): void {
  const { services: s } = deps;
  const dialogs = new Proxy(deps.dialogs, {
    get(target, property) {
      const method = target[property as keyof DialogPort];
      if (typeof method !== 'function') return method;
      return async (...args: unknown[]): Promise<unknown> => {
        deps.auth?.requireAccess();
        const epoch = deps.auth?.epoch;
        const value: unknown = await Reflect.apply(method, target, args);
        if (epoch !== undefined) deps.auth?.requireEpoch(epoch);
        return value;
      };
    },
  });

  const handlers: { [C in InvokeChannel]: Handler<C> } = {
    ...audioEditorHandlers(deps, dialogs, privateLease),
    ...plexHandlers(s.plex),
    ...subtitleHandlers(deps),
    ...cinemaHandlers(deps, dialogs),
    'music:cancel': () => {
      deps.music?.cancel();
    },
    'music:folder': async () => {
      const verify = privateLease();
      const revision = deps.music?.revision;
      const folder = await dialogs.pickMusicFolder?.();
      verify();
      if (!folder) return null;
      if (!deps.music) throw new AppError('INVALID_STATE');
      if (revision !== deps.music.revision) throw new AppError('CANCELLED');
      return deps.music.addFolder(folder, verify);
    },
    'music:nasFolder': async ({ id, relativePath }) => {
      const verify = privateLease();
      const revision = deps.music?.revision;
      if (!deps.music) throw new AppError('INVALID_STATE');
      const folder = await s.nas.folder(id, relativePath);
      verify();
      if (revision !== deps.music.revision) throw new AppError('CANCELLED');
      return deps.music.addFolder(folder, verify);
    },
    'music:pick': async () => {
      const verify = privateLease();
      const files = await dialogs.pickMusicFiles?.();
      verify();
      if (!files) return null;
      if (!deps.music) throw new AppError('INVALID_STATE');
      return deps.music.select(files, verify);
    },
    'music:nas': async ({ id, relativePath }) => {
      const verify = privateLease();
      if (!deps.music) throw new AppError('INVALID_STATE');
      const file = await s.nas.audio(id, relativePath);
      verify();
      return deps.music.select([file], verify);
    },
    'music:native': ({ id }) => {
      if (!deps.music) throw new AppError('INVALID_STATE');
      return deps.music.native(id, privateLease());
    },
    'online:browser': (command) => {
      if (!deps.onlineBrowser)
        throw new AppError('INVALID_STATE', '내장 브라우저를 사용할 수 없습니다.');
      return deps.onlineBrowser(command);
    },
    'youtube:openExternal': async (target) => {
      await shell.openExternal(watchUrl(target));
      return { opened: true };
    },
    'youtube:openMusic': async () => {
      await shell.openExternal('https://music.youtube.com/');
      return { opened: true };
    },
    'youtube:clipboardUrl': async () => {
      const text = await clipboard.readText();
      const target = text.length <= 4096 ? parseYouTubeUrl(text) : null;
      return target ? watchUrl(target) : null;
    },
    'auth:status': () => requireAuth().status(),
    'auth:unlock': ({ password }) => requireAuth().unlock(password),
    'auth:lock': () => requireAuth().lock(),
    'auth:configure': ({ currentPassword, primaryPassword, coverPassword }) =>
      requireAuth().configure(currentPassword, primaryPassword, coverPassword),
    'auth:disable': ({ currentPassword }) => requireAuth().disable(currentPassword),
    ...nasHandlers(deps, dialogs, privateLease),
    ...playerHandlers(deps),
    'app:info': () => ({
      version: deps.appVersion,
      platform: process.platform,
      isPackaged: deps.isPackaged,
    }),

    'tools:status': () => s.toolStatus() ?? emptyToolStatus(),
    'tools:recheck': () => s.refreshTools(),

    'settings:get': () => s.settings.get(),
    'settings:update': async (patch) => {
      const before = s.settings.get();
      const next = s.settings.update(patch);
      // 도구 경로가 바뀌었을 때만 다시 탐지한다
      if (before.ffmpegPath !== next.ffmpegPath || before.ffprobePath !== next.ffprobePath) {
        await s.refreshTools();
      }
      return next;
    },

    'jobs:pickFiles': async () => {
      const paths = await dialogs.pickFiles();
      if (!paths) return null;
      return s.queue.addPaths(paths, false);
    },
    'jobs:pickFolder': async ({ includeSubfolders }) => {
      const folder = await dialogs.pickFolder();
      if (!folder) return null;
      return s.queue.addPaths([folder], includeSubfolders);
    },
    'jobs:addPaths': ({ paths, includeSubfolders }) => s.queue.addPaths(paths, includeSubfolders),
    'jobs:list': () => s.queue.list(),
    'jobs:updateSettings': ({ id, settings }) => s.queue.updateSettings(id, settings),
    'jobs:move': ({ id, direction }) => s.queue.move(id, direction),
    'jobs:start': ({ ids }) => s.queue.start(ids),
    'jobs:unqueue': ({ id }) => s.queue.unqueue(id),
    'jobs:cancel': ({ id }) => s.queue.cancel(id),
    'jobs:retry': ({ id }) => s.queue.retry(id),
    'jobs:remove': ({ id }) => ({ removed: s.queue.remove(id) }),
    'jobs:recommend': ({ id }) => s.queue.recommend(id),
    'jobs:cancelRecommend': ({ id }) => {
      s.queue.cancelRecommend(id);
      return { cancelled: true };
    },

    'queue:state': () => s.queue.queueState(),
    'queue:setPaused': ({ paused }) => s.queue.setPaused(paused),

    'history:list': ({ limit, offset }) => {
      const page = s.jobs.history(limit, offset);
      return { items: page.items.map(toView), total: page.total };
    },

    'shell:showInFolder': ({ path }) => {
      // 앱이 기록한 작업의 입력·출력 경로만 연다 (임의 경로를 탐색기로 여는 것을 막는다)
      if (!s.jobs.hasPath(path))
        throw new AppError('INVALID_REQUEST', '작업 기록에 없는 경로입니다');
      if (!fs.existsSync(path)) throw new AppError('INPUT_MISSING', path);
      shell.showItemInFolder(path);
      return { opened: true };
    },

    'logs:export': async ({ maskPaths }) => {
      const target = await dialogs.saveLogFile(
        `videoslim-log-${new Date().toISOString().slice(0, 10)}.txt`,
      );
      if (!target) return null;
      s.logger.exportTo(target, maskPaths);
      return { path: target };
    },

    // ----- 미디어 라이브러리 -----
    'library:roots.list': () => s.library.listRoots(),
    'library:roots.add': async ({ includeSubfolders }) => {
      const dir = await dialogs.pickLibraryFolder();
      return dir ? s.library.addRoot(dir, includeSubfolders) : null;
    },
    'library:roots.addPath': ({ path: dir, includeSubfolders }) =>
      s.library.addRoot(dir, includeSubfolders),
    'library:roots.remove': ({ id }) => ({ removed: s.library.removeRoot(id) }),
    'library:roots.reindex': ({ id }) => s.library.reindex(id),
    'library:indexing.state': () => s.indexer.getState(),
    'library:indexing.cancel': () => s.indexer.cancel(),
    'library:tree': ({ rootId }) => s.library.tree(rootId),
    'library:items.query': (q) => s.library.query(q),
    'library:item.get': ({ id }) => s.library.get(id),
    'library:meta.set': ({ id, rating, label, note }) =>
      s.library.setMeta(id, { rating, label, note }),
    'library:tags.list': () => s.library.listTags(),
    'library:tags.set': ({ id, tags }) => s.library.setTags(id, tags),
    'library:thumb': async ({ id }) => {
      const url = await s.library.thumbUrl(id);
      return url ? { url } : null;
    },
    'library:scrub': ({ id }) => s.library.scrubUrls(id),
    'library:source': ({ ref }) => s.previews.source(ref),
    'library:frame': ({ ref, timeSec }) => s.previews.frame(ref, timeSec),
    'library:proxy.create': async ({ id }) => ({ previewId: await s.previews.createProxy(id) }),
    'library:settingsPreview.create': ({ jobId, startSec, durationSec }) => ({
      previewId: s.previews.createSettingsPreview(jobId, startSec, durationSec),
    }),
    'library:preview.cancel': ({ previewId }) => ({ cancelled: s.previews.cancel(previewId) }),
    'library:previews.list': ({ sourceKey }) => s.previews.list(sourceKey),
    'library:preview.remove': ({ previewId }) => ({ removed: s.previews.remove(previewId) }),
    'library:enqueue': ({ ids }) => s.library.enqueue(ids),
    'library:duplicates': () => s.library.duplicates(),
    'library:duplicates.verify': async ({ ids }) => ({
      hashes: await s.library.verifyDuplicates(ids),
    }),
    'library:cache.stats': () => s.library.cacheStats(),
    'library:cache.clear': () => s.library.clearCache(),
    'library:cut': ({ id, startSec, endSec, mode }) => s.clipCut.cut(id, startSec, endSec, mode),
    'library:extractAudio': ({ id }) => s.clipCut.extractAudio(id),
    'library:cutRanges': ({ id, ranges, mode }) => s.clipCut.cutRanges(id, ranges, mode),
    'library:saveFrame': ({ id, timeSec }) => s.clipCut.saveFrame(id, timeSec),
    'library:subtitles': ({ id }) => {
      const item = s.library.get(id);
      return loadSubtitlesFor(item.path);
    },
    'library:pixel': ({ id, x, y }) => s.imageEdit.pixel(s.library.get(id).path, x, y),
    'viewer:pickFile': async () => {
      const p = await dialogs.pickViewerFile();
      return p ? { path: p } : null;
    },
    'viewer:pickFolder': async () => {
      const p = await dialogs.pickViewerFolder();
      return p ? { path: p } : null;
    },
    'viewer:listFolder': ({ path: dir }) => ({ paths: s.archive.folderImages(dir) }),
    'archive:list': ({ path: zip }) => s.archive.list(zip),
    'archive:open': ({ path: zip, name }) => s.archive.open(zip, name),
    'library:keyframes': async ({ id }) => ({ times: await s.clipCut.keyframeTimes(id) }),
    'library:stripMetadata': ({ id }) => s.clipCut.stripMetadata(id),
    'window:alwaysOnTop': ({ on }) => ({ on: deps.windowCtl.setAlwaysOnTop(on) }),
    'edit:exportKcp': async ({ projectId }) => {
      const project = s.videoEdit.get(projectId);
      const target = await dialogs.saveKcp(
        `${project.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || '프로젝트'}.kcp`,
      );
      if (!target) return null;
      const out = target.toLowerCase().endsWith('.kcp') ? target : `${target}.kcp`;
      fs.writeFileSync(
        out,
        JSON.stringify({ format: 'kcp', version: 1, project }, null, 2),
        'utf8',
      );
      return { path: out };
    },
    'edit:importKcp': async () => {
      const file = await dialogs.openKcp();
      if (!file) return null;
      const st = fs.statSync(file);
      if (st.size > 5 * 1024 * 1024)
        throw new AppError('INVALID_REQUEST', '.kcp 파일이 너무 큽니다');
      let raw: unknown;
      try {
        raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch (err) {
        throw new AppError('INVALID_REQUEST', '.kcp 파일을 읽을 수 없습니다', { cause: err });
      }
      const parsed = kcpFileSchema.safeParse(raw);
      if (!parsed.success)
        throw new AppError('INVALID_REQUEST', '.kcp 파일 형식이 올바르지 않습니다');
      return s.videoEdit.importProject(parsed.data.project);
    },

    'image:open': ({ path }) => s.imageEdit.open(path),
    'image:pickOpen': async () => {
      const p = await dialogs.pickImage();
      return p ? s.imageEdit.open(p) : null;
    },
    'image:preview': ({ path, ops, maxWidth }) => s.imageEdit.preview(path, ops, maxWidth),
    'image:export': (req) => s.imageEdit.exportImage(req),
    'image:pickSavePath': async ({ defaultName, format }) => {
      const p = await dialogs.saveImageAs(defaultName, format === 'jpeg' ? 'jpg' : format);
      return p ? { path: p } : null;
    },
    'edit:projects.list': () => s.videoEdit.list(),
    'edit:project.create': ({ name }) => s.videoEdit.create(name),
    'edit:project.get': ({ id }) => s.videoEdit.get(id),
    'edit:project.save': ({ project }) => s.videoEdit.save(project),
    'edit:project.delete': ({ id }) => ({ removed: s.videoEdit.delete(id) }),
    'edit:source.probe': ({ path }) => s.videoEdit.probeSource(path),
    'edit:pickMedia': async ({ kind }) => {
      const paths = await dialogs.pickMedia(kind);
      return paths ? { paths } : null;
    },
    'edit:frame': ({ path, timeSec }) => s.videoEdit.frame(path, timeSec),
    'edit:mediaUrl': ({ path }) => s.videoEdit.mediaUrl(path),
    'edit:lossless.check': ({ projectId }) => s.videoEdit.losslessCheck(projectId),
    'edit:missing': ({ projectId }) => s.videoEdit.missingSources(projectId),
    'edit:subtitle.read': async () => {
      const p = await dialogs.pickSubtitleFile();
      return p ? s.videoEdit.readSubtitle(p) : null;
    },
    'edit:relink': ({ projectId, oldPath, newPath }) =>
      s.videoEdit.relinkSource(projectId, oldPath, newPath),
    'edit:lossless.merge': ({ projectId, target }) => ({
      renderId: s.videoEdit.losslessMerge(projectId, target),
    }),
    'edit:waveform': ({ path }) => s.videoEdit.waveform(path),
    'edit:render': ({ projectId, mode, target, range, expectedRevision }) => ({
      renderId: s.videoEdit.render(projectId, mode, target, range ?? null, expectedRevision),
    }),
    'edit:render.cancel': ({ renderId }) => ({ cancelled: s.videoEdit.cancel(renderId) }),
    'edit:pickExportPath': async ({ defaultName, ext }) => {
      const p = await dialogs.saveVideoAs(defaultName, ext);
      return p ? { path: p } : null;
    },
    'capture:sources': () => requireCapture().sources(),
    'capture:take': ({ sourceId, delaySec, hideApp, options }) =>
      requireCapture().take(sourceId, delaySec, hideApp, options),
    'capture:workspace': command => requireCapture().workspace(command),
  };

  function requireCapture(): CapturePort {
    if (!deps.capture)
      throw new AppError('CAPTURE_FAILED', '이 환경에서는 화면 캡처를 쓸 수 없습니다');
    return deps.capture;
  }
  function requireAuth(): AuthService {
    if (!deps.auth) throw new AppError('INVALID_STATE', '인증 서비스가 준비되지 않았습니다.');
    return deps.auth;
  }
  function privateLease(): () => void {
    const epoch = deps.auth?.epoch;
    return () => {
      if (epoch !== undefined) requireAuth().requireEpoch(epoch);
    };
  }

  for (const channel of CHANNEL_NAMES.invoke) {
    registerChannel(channel, handlers, s, deps);
  }
}

/**
 * 채널 하나를 등록한다. 제네릭으로 묶어 채널별 요청·응답 타입이 끝까지 유지되게 한다.
 */
// C 는 본문의 핸들러 조회와 요청 타입 단언을 채널별로 묶기 위해 필요하다.
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
function registerChannel<C extends InvokeChannel>(
  channel: C,
  handlers: { [K in InvokeChannel]: Handler<K> },
  s: AppServices,
  deps: IpcDeps,
): void {
  const schema = invokeSchemas[channel];
  ipcMain.removeHandler(channel);
  ipcMain.handle(
    channel,
    async (event: IpcMainInvokeEvent, raw: unknown): Promise<IpcResult<unknown>> => {
      const authentication = channel.startsWith('auth:');
      const epoch = deps.auth?.epoch;
      try {
        if (deps.trustedSender && !deps.trustedSender(event, channel))
          throw new AppError('AUTH_REQUIRED');
        if (!authentication) deps.auth?.requireAccess();
        const parsed = schema.safeParse(raw);
        if (!parsed.success) {
          throw new AppError(
            'INVALID_REQUEST',
            parsed.error.issues.map((i) => i.message).join('; '),
          );
        }
        const data = await handlers[channel](parsed.data as InvokeContract[C]['request']);
        if (!authentication && epoch !== undefined) deps.auth?.requireEpoch(epoch);
        return { ok: true, data };
      } catch (err) {
        // A delayed failure can contain a private filename, just like a successful result.
        const revoked =
          !authentication && deps.auth && (!deps.auth.canRead() || epoch !== deps.auth.epoch);
        const app = revoked ? new AppError('AUTH_REQUIRED') : AppError.from(err);
        s.logger.warn('ipc error', { channel, code: app.code, detail: app.detail });
        return { ok: false, error: app.toPayload() };
      }
    },
  );
}

function emptyToolStatus(): import('../../shared/types/domain').ToolStatus {
  const none = {
    path: null,
    source: 'missing' as const,
    version: null,
    error: '아직 탐지하지 않았습니다',
  };
  return {
    ffmpeg: { name: 'ffmpeg', ...none },
    ffprobe: { name: 'ffprobe', ...none },
    ready: false,
    encoders: [],
    hardwareEncoders: [],
  };
}
