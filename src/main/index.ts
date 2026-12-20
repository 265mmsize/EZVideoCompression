import { CaptureWorkspaceService } from './services/image/CaptureWorkspaceService';
import type { CaptureSettings } from '../shared/capture';
import { AnnotationRenderer } from './services/image/AnnotationRenderer';
import { isDspRadioStream } from '../shared/music';
import { MusicFiles } from './services/MusicFiles';
import { OnlineBrowser } from './services/OnlineBrowser';
/**
 * Electron 메인 프로세스 진입점.
 *
 * 책임: 창 생성과 보안 설정, 단일 인스턴스 보장, 서비스 조립, IPC 등록, 종료 시 정리.
 * 영상 처리 로직은 여기에 두지 않는다 (src/main/services 에서 Electron 없이 테스트한다).
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Readable } from 'node:stream';
import fs from 'node:fs';
import {
  app,
  globalShortcut,
  Tray,
  Menu,
  nativeImage,
  BrowserWindow,
  dialog,
  protocol,
  session,
  safeStorage,
  type FileFilter,
} from 'electron';
import { loginNas } from './platform/nasLogin';
import {
  MEDIA_SCHEME,
  planMediaResponse,
  tokenFromUrl,
} from './services/library/MediaTokenRegistry';
import { ScreenCaptureService } from './services/image/ScreenCaptureService';
import { createServices, type AppServices } from './container';
import {
  EMBED_REFERER,
  isYouTubeRequest,
  isYouTubeEmbedRequest,
} from './services/youtube/youtubePolicy';
import { registerIpc, type DialogPort } from './ipc/registerIpc';
import { CHANNEL_NAMES, type EventChannel } from '../shared/contracts/ipc';
import { AuthService } from './services/AuthService';
import type { AuthStatus } from '../shared/auth';
import type { PlayerStatus } from '../shared/types/domain';

const isDev = !app.isPackaged;
let services: AppServices | null = null;
let mainWindow: BrowserWindow | null = null;
let auth: AuthService | null = null;
let musicFiles: MusicFiles | null = null;
let captureWorkspace: CaptureWorkspaceService | null = null;
let captureService: ScreenCaptureService | null = null;
let captureShortcut: string | null = null;
let captureTray: Tray | null = null;
const onlineBrowser = new OnlineBrowser(
  () => mainWindow,
  () => !!auth?.canRead() && mainWindowView === 'workspace',
);
let mainWindowView: AuthStatus['view'] = 'workspace';

const VIDEO_FILTER: FileFilter = {
  name: '영상 파일',
  extensions: [
    'mp4',
    'm4v',
    'mov',
    'mkv',
    'avi',
    'webm',
    'wmv',
    'flv',
    'mpg',
    'mpeg',
    'ts',
    'mts',
    'm2ts',
    '3gp',
    'ogv',
  ],
};

// 미디어 전용 프로토콜. app.whenReady() 전에 등록해야 한다.
// stream: true 가 있어야 <video> 의 Range 요청(탐색)이 동작한다. 외부 네트워크 접근과는 무관하다.
protocol.registerSchemesAsPrivileged([
  {
    scheme: MEDIA_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      stream: true,
      supportFetchAPI: true,
      // 교차 출처 요청(소리 그래프의 미디어 요소)을 허용한다. 응답 헤더로 출처를 연다
      corsEnabled: true,
      bypassCSP: false,
    },
  },
]);

// 단일 인스턴스: 두 번째 실행은 기존 창을 앞으로 가져오고 종료한다 (DB 동시 접근 방지)
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (auth && mainWindowView !== auth.status().view) return;
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  void app.whenReady().then(() => bootstrap());
}

function bundledBinDir(): string | null {
  // 패키징 후: resources/binaries/<platform>-<arch>, 개발 중: 프로젝트의 resources/binaries/<platform>-<arch>
  const sub = `${process.platform}-${process.arch}`;
  const base = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), 'resources');
  return path.join(base, 'binaries', sub);
}

function emit(channel: EventChannel, payload: unknown): void {
  const privateEvent = channel !== 'auth:changed';
  if (privateEvent && (!auth?.canRead() || mainWindowView !== 'workspace')) return;
  if (channel === 'player:changed' && mainWindow && !mainWindow.isDestroyed()) {
    // The renderer drives text captions while the separate native window is in front.
    const throttle = !(payload as PlayerStatus).running;
    if (mainWindow.webContents.getBackgroundThrottling() !== throttle)
      mainWindow.webContents.setBackgroundThrottling(throttle);
  }
  for (const win of BrowserWindow.getAllWindows()) {
    // During replacement the previous cover/lock window can still exist briefly.
    if (privateEvent && win !== mainWindow) continue;
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
}

const annotationRenderer = new AnnotationRenderer(
  () => auth?.canRead() ?? false,
  () => auth?.epoch ?? 0,
);
app.on('before-quit', () => annotationRenderer.cancel());

function bootstrap(): void {
  auth = new AuthService(
    path.join(app.getPath('userData'), 'privacy-lock.json'),
    (state, transition) => {
      emit('auth:changed', state);
      if (!transition) return;
      void onlineBrowser.reset();
      musicFiles?.clear();
      services?.audioEditor.clear();
      services?.imageEdit.cancel();
      annotationRenderer.cancel();
      captureService?.cancel();
      captureWorkspace?.cancel();
      const epoch = auth?.epoch;
      mainWindow?.webContents.setAudioMuted(true);
      mainWindow?.hide();
      const s = services;
      void Promise.allSettled(s ? [s.player.close(), s.nativePlayer.stop()] : []).then(() => {
        if (!closing && auth?.epoch === epoch) createWindow();
      });
    },
  );
  services = createServices({
    renderAnnotations: annotationRenderer.render,
    appVersion: app.getVersion(),
    nasCredentials: {
      canAccess: () => auth?.canRead() ?? false,
      available: async () =>
        process.platform === 'win32' && (await safeStorage.isAsyncEncryptionAvailable()),
      encrypt: (value) => safeStorage.encryptStringAsync(value),
      decrypt: async (value) => (await safeStorage.decryptStringAsync(value)).result,
      connect: loginNas,
    },
    canAccess: () => auth?.canRead() ?? false,
    accessVersion: () => auth?.epoch ?? 0,
    userDataDir: app.getPath('userData'),
    nextPlayerDir: app.isPackaged
      ? path.join(process.resourcesPath, 'nextplayer')
      : path.resolve(__dirname, '../nextplayer'),
    bundledBinDir: bundledBinDir(),
    nativePlayerDir: app.isPackaged
      ? path.join(process.resourcesPath, 'native', 'potx')
      : path.resolve(__dirname, '../native'),
    exeSuffix: process.platform === 'win32' ? '.exe' : '',
    emit,
    echoLogs: isDev,
  });

  musicFiles = new MusicFiles(services.tokens, services.player);
  const dialogs: DialogPort = {
    pickAudioEdit: async () => {
      const options: Electron.OpenDialogOptions = {
        title: '편집할 음성·오디오 또는 영상 열기',
        properties: ['openFile'],
        filters: [
          {
            name: '오디오·영상',
            extensions: [
              'wav',
              'flac',
              'mp3',
              'm4a',
              'aac',
              'ogg',
              'opus',
              'wma',
              'mp4',
              'mkv',
              'mov',
              'webm',
            ],
          },
          { name: '모든 파일', extensions: ['*'] },
        ],
      };
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options);
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
    saveAudioEdit: async (name) => {
      const options: Electron.SaveDialogOptions = {
        title: '편집한 오디오를 새 WAV로 저장',
        defaultPath: name,
        filters: [{ name: 'WAV PCM16', extensions: ['wav'] }],
      };
      const result = mainWindow
        ? await dialog.showSaveDialog(mainWindow, options)
        : await dialog.showSaveDialog(options);
      return result.canceled ? null : result.filePath;
    },
    pickMusicFolder: async () => {
      const options: Electron.OpenDialogOptions = {
        title: '음악 폴더 추가 · 하위 폴더 포함',
        properties: ['openDirectory', 'dontAddToRecent'],
      };
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options);
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
    pickMusicFiles: async () => {
      const options: Electron.OpenDialogOptions = {
        title: '음악 파일 열기',
        properties: ['openFile', 'multiSelections'],
        filters: [
          {
            name: '음악 파일',
            extensions: ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus', 'wma'],
          },
        ],
      };
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options);
      return result.canceled ? null : result.filePaths;
    },
    pickMoviePoster: async () => {
      const options: Electron.OpenDialogOptions = {
        title: '영화 포스터 선택',
        properties: ['openFile'],
        filters: [{ name: '포스터 이미지', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
      };
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options);
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
    pickNasDestination: async () => {
      const options: Electron.OpenDialogOptions = {
        title: 'NAS 파일을 내려받을 폴더 선택',
        properties: ['openDirectory'],
      };
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options);
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
    pickNasFiles: async () => {
      const options: Electron.OpenDialogOptions = {
        title: 'NAS로 업로드할 파일 선택',
        properties: ['openFile', 'multiSelections'],
      };
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options);
      return result.canceled ? null : result.filePaths;
    },
    pickFiles: async () => {
      const options: Electron.OpenDialogOptions = {
        title: '영상 파일 선택',
        properties: ['openFile', 'multiSelections'],
        filters: [VIDEO_FILTER, { name: '모든 파일', extensions: ['*'] }],
      };
      const res = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options);
      return res.canceled ? null : res.filePaths;
    },
    pickFolder: async () => {
      const options: Electron.OpenDialogOptions = {
        title: '영상 폴더 선택',
        properties: ['openDirectory'],
      };
      const res = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options);
      return res.canceled ? null : (res.filePaths[0] ?? null);
    },
    pickLibraryFolder: async () => {
      const options: Electron.OpenDialogOptions = {
        title: '라이브러리에 등록할 폴더 선택',
        properties: ['openDirectory'],
      };
      const res = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options);
      return res.canceled ? null : (res.filePaths[0] ?? null);
    },
    pickImage: async () => {
      const options: Electron.OpenDialogOptions = {
        title: '편집할 이미지 선택',
        properties: ['openFile'],
        filters: [
          {
            name: '이미지',
            extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'avif'],
          },
          { name: '모든 파일', extensions: ['*'] },
        ],
      };
      const res = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options);
      return res.canceled ? null : (res.filePaths[0] ?? null);
    },
    saveImageAs: async (defaultName, ext) => {
      const options: Electron.SaveDialogOptions = {
        title: '편집 결과 저장 (기존 파일은 덮어쓰지 않고 번호를 붙입니다)',
        defaultPath: defaultName,
        filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
      };
      const res = mainWindow
        ? await dialog.showSaveDialog(mainWindow, options)
        : await dialog.showSaveDialog(options);
      return res.canceled ? null : res.filePath;
    },
    pickViewerFile: async () => {
      const options: Electron.OpenDialogOptions = {
        title: '열어 볼 이미지 또는 압축 파일 (ZIP, CBZ) 선택',
        properties: ['openFile'],
        filters: [
          {
            name: '이미지와 압축 파일',
            extensions: [
              'jpg',
              'jpeg',
              'png',
              'gif',
              'webp',
              'bmp',
              'avif',
              'tif',
              'tiff',
              'zip',
              'cbz',
            ],
          },
          { name: '모든 파일', extensions: ['*'] },
        ],
      };
      const res = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options);
      return res.canceled ? null : (res.filePaths[0] ?? null);
    },
    pickSubtitleFile: async () => {
      const options: Electron.OpenDialogOptions = {
        title: '가져올 자막 파일 선택',
        properties: ['openFile'],
        filters: [
          { name: '자막 파일', extensions: ['srt', 'vtt', 'ass', 'ssa'] },
          { name: '모든 파일', extensions: ['*'] },
        ],
      };
      const res = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options);
      return res.canceled ? null : (res.filePaths[0] ?? null);
    },
    pickViewerFolder: async () => {
      const options: Electron.OpenDialogOptions = {
        title: '이미지 폴더 선택',
        properties: ['openDirectory'],
      };
      const res = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options);
      return res.canceled ? null : (res.filePaths[0] ?? null);
    },
    saveKcp: async (defaultName) => {
      const options: Electron.SaveDialogOptions = {
        title: '킹컷 프로젝트 파일 저장 (.kcp)',
        defaultPath: defaultName,
        filters: [{ name: '프로젝트', extensions: ['kcp'] }],
      };
      const res = mainWindow
        ? await dialog.showSaveDialog(mainWindow, options)
        : await dialog.showSaveDialog(options);
      return res.canceled ? null : res.filePath;
    },
    openKcp: async () => {
      const options: Electron.OpenDialogOptions = {
        title: '킹컷 프로젝트 파일 열기 (.kcp)',
        properties: ['openFile'],
        filters: [
          { name: '프로젝트', extensions: ['kcp'] },
          { name: '모든 파일', extensions: ['*'] },
        ],
      };
      const res = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options);
      return res.canceled ? null : (res.filePaths[0] ?? null);
    },
    pickMedia: async (kind) => {
      const filters: Electron.FileFilter[] =
        kind === 'video'
          ? [VIDEO_FILTER]
          : kind === 'audio'
            ? [
                {
                  name: '음악·음성',
                  extensions: ['mp3', 'aac', 'm4a', 'wav', 'flac', 'ogg', 'opus', 'wma'],
                },
              ]
            : [{ name: '이미지', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }];
      const options: Electron.OpenDialogOptions = {
        title:
          kind === 'video'
            ? '클립으로 추가할 영상 선택'
            : kind === 'audio'
              ? '배경 음악 선택'
              : '워터마크 이미지 선택',
        properties: kind === 'video' ? ['openFile', 'multiSelections'] : ['openFile'],
        filters: [...filters, { name: '모든 파일', extensions: ['*'] }],
      };
      const res = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options);
      return res.canceled ? null : res.filePaths;
    },
    saveVideoAs: async (defaultName, ext) => {
      const options: Electron.SaveDialogOptions = {
        title: '편집 영상 내보내기 (기존 파일은 덮어쓰지 않고 번호를 붙입니다)',
        defaultPath: defaultName,
        filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
      };
      const res = mainWindow
        ? await dialog.showSaveDialog(mainWindow, options)
        : await dialog.showSaveDialog(options);
      return res.canceled ? null : res.filePath;
    },
    saveLogFile: async (defaultName) => {
      const options: Electron.SaveDialogOptions = {
        title: '지원용 로그 내보내기',
        defaultPath: defaultName,
        filters: [{ name: '텍스트', extensions: ['txt'] }],
      };
      const res = mainWindow
        ? await dialog.showSaveDialog(mainWindow, options)
        : await dialog.showSaveDialog(options);
      return res.canceled ? null : res.filePath;
    },
  };

  const capture = new ScreenCaptureService({
    dir: path.join(app.getPath('userData'), 'capture-workspace', 'raw'),
    canAccess: () => auth?.canRead() ?? false,
    epoch: () => auth?.epoch ?? 0,
    logger: services.logger,
    hideApp: () => {
      if (mainWindow && !mainWindow.isMinimized()) mainWindow.minimize();
    },
    showApp: () => {
      if (mainWindow?.isMinimized()) mainWindow.restore();
      mainWindow?.focus();
    },
  });

  captureService = capture;
  const configureCaptureShortcut = (settings: CaptureSettings, explicit = false): boolean => {
    if (captureTray) {
      captureTray.destroy();
      captureTray = null;
    }
    if (settings.tray) {
      captureTray = new Tray(windowIconPath() ?? nativeImage.createEmpty());
      captureTray.setToolTip('VideoSlim Desktop');
      const show = () => {
        mainWindow?.show();
        if (mainWindow?.isMinimized()) mainWindow.restore();
        mainWindow?.focus();
      };
      captureTray.on('double-click', show);
      captureTray.setContextMenu(
        Menu.buildFromTemplate([
          { label: 'VideoSlim 열기', click: show },
          { type: 'separator' },
          { label: '종료', click: () => app.quit() },
        ]),
      );
    }
    if (app.isPackaged && (explicit || settings.startup))
      app.setLoginItemSettings({ openAtLogin: settings.startup });
    if (captureShortcut) {
      globalShortcut.unregister(captureShortcut);
      captureShortcut = null;
    }
    if (settings.shortcut === 'off') return false;
    const active = globalShortcut.register(settings.shortcut, () => {
      if (!auth?.canRead() || mainWindowView !== 'workspace') return;
      void (async () => {
        const kind =
          settings.options.mode === 'unit' || settings.options.mode === 'scroll'
            ? 'window'
            : 'screen';
        if (kind === 'window') {
          mainWindow?.show();
          if (mainWindow?.isMinimized()) mainWindow.restore();
          mainWindow?.focus();
          emit('capture:requested', undefined);
          return;
        }
        const source = (await capture.sources()).find((s) => s.kind === kind);
        if (!source) return;
        const result = await capture.take(
          source.id,
          settings.delaySec,
          settings.hideApp,
          settings.options,
        );
        await captureWorkspace?.add(result);
        emit('capture:completed', result.path);
      })().catch((error: unknown) =>
        services?.logger.warn('capture shortcut failed', { error: String(error) }),
      );
    });
    if (active) captureShortcut = settings.shortcut;
    return active;
  };
  const workspace = new CaptureWorkspaceService({
    dir: path.join(app.getPath('userData'), 'capture-workspace'),
    images: services.imageEdit,
    canAccess: () => auth?.canRead() ?? false,
    epoch: () => auth?.epoch ?? 0,
    pickFolder: async () => {
      const res = await dialog.showOpenDialog({
        title: '캡처 저장 폴더',
        properties: ['openDirectory', 'createDirectory'],
      });
      return res.canceled ? null : (res.filePaths[0] ?? null);
    },
    shortcut: (settings) => configureCaptureShortcut(settings, true),
  });
  captureWorkspace = workspace;
  configureCaptureShortcut(workspace.preferences);
  app.on('before-quit', () => {
    capture.cancel();
    captureWorkspace?.cancel();
    if (captureShortcut) globalShortcut.unregister(captureShortcut);
  });

  registerIpc({
    music: musicFiles,
    onlineBrowser: (command) => onlineBrowser.command(command),
    auth,
    trustedSender: (event, channel) =>
      !!mainWindow &&
      event.sender === mainWindow.webContents &&
      event.senderFrame === mainWindow.webContents.mainFrame &&
      (channel.startsWith('auth:') || mainWindowView === auth?.status().view),
    services,
    dialogs,
    windowCtl: {
      setAlwaysOnTop: (on) => {
        if (!mainWindow) return false;
        mainWindow.setAlwaysOnTop(on);
        return mainWindow.isAlwaysOnTop();
      },
    },
    capture: {
      sources: () => capture.sources(),
      take: async (id, delay, hide, options) => {
        const result = await capture.take(id, delay, hide, options);
        await workspace.add(result);
        return result;
      },
      workspace: (command) => {
        if (command.action === 'cancel') capture.cancel();
        return workspace.command(command);
      },
    },
    appVersion: app.getVersion(),
    isPackaged: app.isPackaged,
  });

  // 이전 실행이 끝나지 않은 작업을 중단 상태로 바꾸고, 앱이 만든 임시 파일을 정리한다
  const recovered = services.queue.recoverInterrupted();
  services.logger.info('startup', { recoveredJobs: recovered, version: app.getVersion() });
  void services.refreshTools();

  installSecurityPolicy();
  installMediaProtocol(services);
  createWindow();
}

/**
 * vslim-media://file/<토큰> 을 실제 파일로 제공한다.
 * 토큰 레지스트리에 없는 요청은 404 다. 경로는 URL 에 실리지 않는다.
 */
function installMediaProtocol(s: AppServices): void {
  protocol.handle(MEDIA_SCHEME, (request) => {
    if (!auth?.canRead())
      return new Response('locked', { status: 403, headers: { 'Cache-Control': 'no-store' } });
    // 교차 출처(CORS) 미디어 요청의 사전 점검: Range 헤더를 허용한다
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': 'Range',
          'Access-Control-Max-Age': '600',
        },
      });
    }
    const token = tokenFromUrl(request.url);
    const entry = token ? s.tokens.resolve(token) : null;
    if (!entry) return new Response('not found', { status: 404 });
    let size: number;
    try {
      size = fs.statSync(entry.path).size;
    } catch {
      return new Response('gone', { status: 404 });
    }
    const plan = planMediaResponse(request.headers.get('range'), size, entry.mime);
    if (plan.status === 416) return new Response(null, { status: 416, headers: plan.headers });
    if (request.method === 'HEAD')
      return new Response(null, { status: plan.status, headers: plan.headers });
    const stream = fs.createReadStream(
      entry.path,
      plan.range ? { start: plan.range.start, end: plan.range.end } : {},
    );
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      status: plan.status,
      headers: plan.headers,
    });
  });
}

function createWindow(): void {
  const previous = mainWindow;
  const view = auth?.status().view ?? 'workspace';
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    title: 'VideoSlim Desktop',
    // Windows 패키지는 실행 파일 리소스의 아이콘을 쓴다. 개발 실행과 Linux 에서는 이 파일을 창 아이콘으로 쓴다.
    icon: windowIconPath(),
    backgroundColor: '#f8fafc',
    show: false,
    webPreferences: {
      ...(view === 'workspace'
        ? {}
        : { partition: view === 'locked' ? 'videoslim-lock' : 'videoslim-cover' }),
      preload: path.join(__dirname, '../preload/index.js'),
      // 보안 기본값: 격리 컨텍스트, 샌드박스, Node 통합 비활성화
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      backgroundThrottling: view !== 'workspace' || !services?.player.status().running,
    },
  });
  mainWindow = window;
  mainWindowView = view;
  if (view !== 'workspace') installSecurityPolicy(window.webContents.session, true);

  window.once('ready-to-show', () => {
    if (mainWindow === window) window.show();
    previous?.close();
  });
  window.on('close', (event) => {
    if (
      !closing &&
      window === mainWindow &&
      captureTray &&
      captureWorkspace?.preferences.closeToTray
    ) {
      event.preventDefault();
      window.hide();
    }
  });
  window.on('closed', () => {
    if (mainWindow === window) void onlineBrowser.reset();
    if (mainWindow === window) mainWindow = null;
  });

  // 외부 탐색과 새 창을 막는다. 열 필요가 있는 외부 주소는 시스템 브라우저로만 연다.
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedAppUrl(url)) event.preventDefault();
  });

  if (isDev && process.env['ELECTRON_RENDERER_URL']) {
    void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL']);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }
}

/** 창 아이콘 경로. 없으면 undefined (Electron 기본 아이콘) */
function windowIconPath(): string | undefined {
  const candidates = [
    path.join(app.getAppPath(), 'build', 'icon.png'),
    path.join(process.resourcesPath, 'icon.png'),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

/** 앱 자신의 렌더러 주소만 허용한다 (번들된 index.html 또는 개발 서버). 임의의 file:// 탐색은 막는다. */
function isAllowedAppUrl(url: string): boolean {
  const dev = process.env['ELECTRON_RENDERER_URL'];
  if (isDev && dev && url.startsWith(dev)) return true;
  return url.split('#')[0]?.split('?')[0] === rendererFileUrl();
}

function rendererFileUrl(): string {
  return pathToFileURL(path.join(__dirname, '../renderer/index.html')).href;
}

/** 세션 단위 정책: 권한 요청 거부, 외부 리소스 로드 차단(오프라인 원칙) */
function installSecurityPolicy(ses = session.defaultSession, restricted = false): void {
  // 전체 화면(미리보기 전체 화면)만 허용하고, 나머지 권한은 모두 거부한다
  ses.setPermissionRequestHandler((_wc, permission, callback) =>
    callback(permission === 'fullscreen'),
  );
  ses.setPermissionCheckHandler((_wc, permission) => permission === 'fullscreen');
  ses.webRequest.onBeforeRequest((details, callback) => {
    const local =
      (restricted ? isRendererResource(details.url) : details.url.startsWith('file://')) ||
      (!restricted && !!auth?.canRead() && details.url.startsWith(`${MEDIA_SCHEME}://`)) ||
      details.url.startsWith('devtools://') ||
      (process.env['ELECTRON_RENDERER_URL'] !== undefined &&
        details.url.startsWith(process.env['ELECTRON_RENDERER_URL']));
    // 유튜브 임베드는 설정에서 켠 경우에만 허용한다 (기본 꺼짐). 설정은 유튜브 요청일 때만 읽는다.
    const youtube =
      !restricted &&
      !!auth?.canRead() &&
      !local &&
      isYouTubeRequest(details.url) &&
      (services?.settings.get().youtubeEmbedEnabled ?? false);
    const radio =
      !restricted &&
      !!auth?.canRead() &&
      details.resourceType === 'media' &&
      isDspRadioStream(details.url);
    callback({ cancel: !(local || youtube || radio) });
  });
  // 유튜브 플레이어 요청에 Referer 를 붙인다 (file:// 앱에서 임베드가 거부되는 것을 막는다)
  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = { ...details.requestHeaders };
    if (isYouTubeEmbedRequest(details.url) && details.resourceType === 'subFrame')
      headers['Referer'] = EMBED_REFERER;
    callback({ requestHeaders: headers });
  });
}

function isRendererResource(url: string): boolean {
  try {
    const file = fileURLToPath(url);
    const relative = path.relative(path.resolve(__dirname, '../renderer'), path.resolve(file));
    return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  } catch {
    return false;
  }
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && services) createWindow();
});

let closing = false;
app.on('before-quit', (event) => {
  if (closing || !services) return;
  // 실행 중 작업을 정리한 뒤 종료한다
  event.preventDefault();
  closing = true;
  captureTray?.destroy();
  captureTray = null;
  musicFiles?.clear();
  void onlineBrowser.reset();
  const s = services;
  void s.close().finally(() => {
    services = null;
    app.exit(0);
  });
});

// 채널 목록이 계약과 어긋나지 않도록 개발 중 한 번 확인한다
if (isDev && CHANNEL_NAMES.invoke.length === 0) {
  throw new Error('IPC 채널 계약이 비어 있습니다');
}
