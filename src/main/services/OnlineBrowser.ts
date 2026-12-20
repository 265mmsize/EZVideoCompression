import { session, shell, WebContentsView, type BrowserWindow, type Session } from 'electron';
import { randomUUID } from 'node:crypto';
import {
  EMPTY_ONLINE_BROWSER,
  onlineUrl,
  type OnlineBrowserCommand,
  type OnlineBrowserStatus,
} from '../../shared/onlineBrowser';
import { AppError } from './AppError';

/** Remote pages have no preload, Node, app IPC, local media protocol or private app cookies. */
export class OnlineBrowser {
  private view: WebContentsView | null = null;
  private owner: BrowserWindow | null = null;
  private lease = '';
  private partition = `videoslim-online-${randomUUID()}`;
  private browserSession: Session | null = null;
  private error = '';
  private fullscreen = false;
  private bounds = { x: 0, y: 0, width: 0, height: 0 };
  private resize = (): void => this.place();

  constructor(
    private readonly window: () => BrowserWindow | null,
    private readonly canAccess: () => boolean,
  ) {}

  status(): OnlineBrowserStatus {
    const wc = this.view?.webContents;
    if (!wc || wc.isDestroyed()) return { ...EMPTY_ONLINE_BROWSER };
    return {
      open: true,
      url: wc.getURL().slice(0, 4096),
      title: wc.getTitle().slice(0, 240),
      loading: wc.isLoading(),
      canBack: wc.navigationHistory.canGoBack(),
      canForward: wc.navigationHistory.canGoForward(),
      error: this.error,
    };
  }

  async command(command: OnlineBrowserCommand): Promise<OnlineBrowserStatus> {
    if (!this.canAccess()) throw new AppError('INVALID_STATE', '잠금을 해제한 뒤 이용하세요.');
    if (command.action === 'open') {
      const url = onlineUrl(command.url);
      if (!url) throw new AppError('INVALID_REQUEST', '공개 HTTPS 사이트 주소를 입력하세요.');
      if (this.lease !== command.lease || !this.view) {
        this.close();
        this.create(command.lease);
      }
      this.bounds = command.bounds;
      this.place();
      this.error = '';
      void this.view?.webContents.loadURL(url).catch(() => {
        /* did-fail-load supplies a safe message. */
      });
    } else {
      if (command.lease !== this.lease) return { ...EMPTY_ONLINE_BROWSER };
      const wc = this.view?.webContents;
      switch (command.action) {
        case 'close':
          this.close();
          break;
        case 'clear':
          await this.reset();
          break;
        case 'bounds':
          this.bounds = command.bounds;
          this.place();
          break;
        case 'back':
          if (wc?.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
          break;
        case 'forward':
          if (wc?.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
          break;
        case 'reload':
          this.error = '';
          wc?.reload();
          break;
        case 'stop':
          wc?.stop();
          break;
        case 'external': {
          const url = wc ? onlineUrl(wc.getURL()) : null;
          if (url) await shell.openExternal(url);
          break;
        }
        case 'fullscreen':
          this.setFullscreen(!this.fullscreen);
          break;
        case 'status':
          break;
      }
    }
    return this.status();
  }

  close(): void {
    this.setFullscreen(false);
    const view = this.view;
    this.view = null;
    this.lease = '';
    if (this.owner && !this.owner.isDestroyed()) {
      this.owner.removeListener('resize', this.resize);
      if (view) this.owner.contentView.removeChildView(view);
    }
    this.owner = null;
    if (view && !view.webContents.isDestroyed()) view.webContents.close();
  }

  async reset(): Promise<void> {
    this.close();
    const old = this.browserSession;
    this.browserSession = null;
    this.partition = `videoslim-online-${randomUUID()}`;
    if (old)
      await Promise.allSettled([
        old.clearStorageData(),
        old.clearCache(),
        old.closeAllConnections(),
      ]);
  }

  private create(lease: string): void {
    const owner = this.window();
    if (!owner || owner.isDestroyed())
      throw new AppError('INVALID_STATE', '앱 창을 사용할 수 없습니다.');
    const ses = this.browserSession ?? session.fromPartition(this.partition, { cache: false });
    if (!this.browserSession) {
      this.browserSession = ses;
      const partition = this.partition;
      ses.setPermissionRequestHandler((_wc, permission, callback) =>
        callback(permission === 'fullscreen'),
      );
      ses.setPermissionCheckHandler((_wc, permission) => permission === 'fullscreen');
      ses.webRequest.onBeforeRequest((details, callback) => {
        const url = details.url;
        const allowed =
          !!onlineUrl(url) ||
          !!onlineUrl(url.replace(/^wss:/, 'https:')) ||
          url.startsWith('blob:') ||
          url.startsWith('data:');
        callback({
          cancel: partition !== this.partition || !this.view || !this.canAccess() || !allowed,
        });
      });
      ses.on('will-download', (event) => {
        event.preventDefault();
        this.error = '이 시청 화면에서는 파일을 다운로드하지 않습니다.';
      });
    }
    const view = new WebContentsView({
      webPreferences: {
        session: ses,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
        navigateOnDragDrop: false,
      },
    });
    this.owner = owner;
    this.view = view;
    this.lease = lease;
    const wc = view.webContents;
    const navigate = (event: Electron.Event, url: string): void => {
      if (!onlineUrl(url)) {
        event.preventDefault();
        this.error = '이 주소는 내장 브라우저에서 열 수 없습니다.';
      }
    };
    wc.on('will-navigate', navigate);
    wc.on('will-redirect', navigate);
    wc.setWindowOpenHandler(({ url }) => {
      if (onlineUrl(url)) void wc.loadURL(url).catch(() => {});
      else this.error = '이 팝업 주소는 열 수 없습니다.';
      return { action: 'deny' };
    });
    wc.on('did-start-navigation', (_event, _url, _inPlace, main) => {
      if (main) this.error = '';
    });
    wc.on('did-fail-load', (_event, code, _description, _url, main) => {
      if (main && code !== -3)
        this.error = '페이지를 열지 못했습니다. 연결을 확인하거나 새로고침하세요.';
    });
    wc.on('render-process-gone', () => {
      this.error = '시청 페이지가 종료되었습니다. 새로고침하거나 다시 여세요.';
    });
    wc.on('enter-html-full-screen', () => this.setFullscreen(true));
    wc.on('leave-html-full-screen', () => this.setFullscreen(false));
    wc.on('before-input-event', (_event, input) => {
      if (input.key === 'Escape' && this.fullscreen) this.setFullscreen(false);
    });
    owner.contentView.addChildView(view);
    owner.on('resize', this.resize);
  }

  private setFullscreen(value: boolean): void {
    if (this.fullscreen === value) return;
    this.fullscreen = value;
    if (this.owner && !this.owner.isDestroyed()) this.owner.setFullScreen(value);
    this.place();
  }
  private place(): void {
    if (!this.owner || this.owner.isDestroyed() || !this.view) return;
    const [width = 0, height = 0] = this.owner.getContentSize();
    const zoom = this.owner.webContents.getZoomFactor();
    const x = this.fullscreen ? 0 : Math.max(0, Math.min(width, Math.round(this.bounds.x * zoom)));
    const y = this.fullscreen ? 0 : Math.max(0, Math.min(height, Math.round(this.bounds.y * zoom)));
    this.view.setBounds({
      x,
      y,
      width: this.fullscreen
        ? width
        : Math.max(0, Math.min(width - x, Math.round(this.bounds.width * zoom))),
      height: this.fullscreen
        ? height
        : Math.max(0, Math.min(height - y, Math.round(this.bounds.height * zoom))),
    });
  }
}
