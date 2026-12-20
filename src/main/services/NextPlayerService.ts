import type { DspSettings } from '../../shared/audioDsp';
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { z } from 'zod';
import type { PlayerCommand, PlayerStatus } from '../../shared/types/domain';
import { AppError } from './AppError';
import { PlaybackCoordinator, type PlaybackTicket } from './PlaybackCoordinator';

const PAYLOAD = [
  'HongsPlayer.exe',
  'HongsPlayer.dll',
  'coreclr.dll',
  'libvlc/win-x64/libvlc.dll',
  'libvlc/win-x64/libvlccore.dll',
];
const stateSchema = z.object({
  state: z.enum(['Empty', 'Opening', 'Playing', 'Paused', 'Stopped', 'Ended', 'Error']),
  path: z.string().nullable(),
  fileName: z.string(),
  timeMs: z.number().nonnegative(),
  durationMs: z.number().nonnegative(),
  canSeek: z.boolean(),
  rate: z.number(),
  volume: z.number().int().min(0).max(100),
  muted: z.boolean(),
  error: z.string().nullable(),
  playedAudioBuffers: z.number().int().nonnegative(),
  displayedPictures: z.number().int().nonnegative(),
});
type Pending = { resolve: () => void; reject: (error: Error) => void; timer: NodeJS.Timeout };
const dualCaptionSchema = z
  .object({
    primary: z.string().max(4000),
    secondary: z.string().max(4000),
    primaryX: z.number().min(0).max(100),
    primaryY: z.number().min(0).max(100),
    secondaryX: z.number().min(0).max(100),
    secondaryY: z.number().min(0).max(100),
    fontSize: z.number().min(12).max(60),
    enabled: z.boolean(),
  })
  .strict();
export type NativeDualCaption = z.infer<typeof dualCaptionSchema>;

/** Local current-user pipe; only this service's child may be stopped. No shell or TCP listener. */
export class NextPlayerService {
  private dsp: DspSettings | null = null;
  async setDsp(value: DspSettings): Promise<PlayerStatus> {
    this.dsp = { ...value };
    if (this.sessionReady && !this.stopping && !this.disposed)
      await this.request('dsp', { settings: this.dsp });
    return this.status();
  }
  private child: ChildProcess | null = null;
  private socket: net.Socket | null = null;
  private closed: Promise<void> = Promise.resolve();
  private starting: Promise<void> | null = null;
  private opening = false;
  private playbackGeneration = 0;
  private readonly playback = new PlaybackCoordinator();

  reserve(verify: () => void = () => {}): PlaybackTicket {
    return this.playback.begin(verify);
  }
  private readonly mediaSessionNonce = randomUUID();
  private stopping = false;
  private closingTask: Promise<void> = Promise.resolve();
  private disposed = false;
  private sessionReady = false;
  private processError: string | null = null;
  private current = stateSchema.parse({
    state: 'Empty',
    path: null,
    fileName: '',
    timeMs: 0,
    durationMs: 0,
    canSeek: false,
    rate: 1,
    volume: 80,
    muted: false,
    error: null,
    playedAudioBuffers: 0,
    displayedPictures: 0,
  });
  private readonly known = new Map<string, string>();
  private readonly pending = new Map<string, Pending>();
  constructor(
    private readonly options: {
      directory: string | null;
      dataDir: string;
      platform?: string;
      canAccess?: () => boolean;
      changed: (status: PlayerStatus) => void;
    },
  ) {}

  status(): PlayerStatus & { mediaSession: string | null } {
    const windows = (this.options.platform ?? process.platform) === 'win32';
    const directory = this.options.directory;
    const available =
      windows &&
      directory !== null &&
      [path.join(directory, 'tools/ffmpeg'), path.resolve(directory, '../binaries/win32-x64')].some(
        (tools) =>
          ['ffmpeg.exe', 'ffprobe.exe'].every((name) =>
            fs.statSync(path.join(tools, name), { throwIfNoEntry: false })?.isFile(),
          ),
      ) &&
      PAYLOAD.every((name) =>
        fs.statSync(path.join(directory, name), { throwIfNoEntry: false })?.isFile(),
      );
    const { path: source, ...state } = this.current;
    return {
      ...state,
      available,
      processId: this.child?.pid ?? null,
      running: this.child !== null,
      ready: this.sessionReady,
      itemId: source === null ? null : (this.known.get(path.resolve(source).toLowerCase()) ?? null),
      mediaSession:
        source === null
          ? null
          : createHash('sha256')
              .update(
                `${this.mediaSessionNonce}\0${this.playbackGeneration}\0${path.resolve(source).toLowerCase()}`,
              )
              .digest('hex'),
      error: this.processError ?? state.error,
      reason: !windows
        ? '고급 재생은 Windows에서 사용할 수 있습니다.'
        : !available
          ? 'HongsPlayer 모듈이 없습니다. 통합 빌드 또는 앱 재설치가 필요합니다.'
          : null,
    };
  }
  private emit(): void {
    this.options.changed(this.status());
  }
  private rejectPending(detail: string): void {
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(new AppError('PLAYER_FAILED', detail));
    }
    this.pending.clear();
  }
  private async start(): Promise<void> {
    if (this.options.canAccess && !this.options.canAccess()) throw new AppError('AUTH_REQUIRED');
    if (this.disposed || this.stopping) throw new AppError('INVALID_STATE');
    if (this.starting) return this.starting;
    if (this.child) {
      if (!this.sessionReady)
        throw new AppError(
          'PLAYER_FAILED',
          '재생기 연결이 끊어졌습니다. 창을 닫은 뒤 다시 여세요.',
        );
      return;
    }
    this.starting = this.startCore().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }
  private async startCore(): Promise<void> {
    if (this.options.canAccess && !this.options.canAccess()) throw new AppError('AUTH_REQUIRED');
    if (!this.status().available || !this.options.directory)
      throw new AppError('PLAYER_FAILED', this.status().reason);
    const directory = this.options.directory;
    fs.mkdirSync(this.options.dataDir, { recursive: true });
    const pipe = `videoslim-nextplayer-${randomUUID().replaceAll('-', '')}`;
    this.processError = null;
    this.sessionReady = false;
    const env = { ...process.env };
    delete env['DOTNET_ROOT'];
    delete env['DOTNET_ROOT_X64'];
    const child = spawn(
      path.join(directory, 'HongsPlayer.exe'),
      ['--data-dir', this.options.dataDir, '--videoslim-pipe', pipe],
      { cwd: directory, env, shell: false, windowsHide: false, stdio: 'ignore' },
    );
    this.child = child;
    this.closed = new Promise<void>((resolve) => {
      child.once('error', (error) => {
        this.processError = error.message;
        this.rejectPending(error.message);
      });
      child.once('close', (code) => {
        if (this.child === child) {
          if (code !== 0 && !this.stopping)
            this.processError ??= `재생기가 종료되었습니다 (${String(code)}).`;
          this.socket?.destroy();
          this.socket = null;
          this.child = null;
          this.sessionReady = false;
          this.current = {
            ...this.current,
            state: 'Stopped',
            path: null,
            fileName: '',
            canSeek: false,
            timeMs: 0,
            durationMs: 0,
          };
          this.rejectPending('재생 창이 닫혔습니다.');
          this.emit();
        }
        resolve();
      });
    });
    this.emit();
    try {
      const until = Date.now() + 25000;
      let connected: net.Socket | null = null;
      while (Date.now() < until && this.child === child) {
        connected = await this.connect(`\\\\.\\pipe\\${pipe}`);
        if (connected) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (!connected)
        throw new AppError(
          'PLAYER_FAILED',
          this.status().error ?? '재생기 연결 시간이 초과되었습니다.',
        );
      this.socket = connected;
      await this.readSession(connected);
      if (this.disposed || this.stopping) throw new AppError('INVALID_STATE');
      if (this.options.canAccess && !this.options.canAccess()) throw new AppError('AUTH_REQUIRED');
    } catch (error) {
      this.processError = error instanceof Error ? error.message : String(error);
      await this.closeOwned();
      this.emit();
      throw error;
    }
  }
  private connect(pipe: string): Promise<net.Socket | null> {
    return new Promise((resolve) => {
      const socket = net.createConnection(pipe);
      const failed = (): void => {
        socket.destroy();
        resolve(null);
      };
      socket.once('error', failed);
      socket.once('connect', () => {
        socket.removeListener('error', failed);
        resolve(socket);
      });
    });
  }
  private readSession(socket: net.Socket): Promise<void> {
    return new Promise((resolve, reject) => {
      let buffer = '';
      let ready = false;
      const timer = setTimeout(() => {
        reject(new AppError('PLAYER_FAILED', '재생기 준비 응답이 없습니다.'));
        socket.destroy();
      }, 10000);
      socket.setEncoding('utf8');
      socket.on('data', (chunk: string) => {
        buffer += chunk;
        if (Buffer.byteLength(buffer, 'utf8') > 262144) {
          socket.destroy(new Error('재생기 메시지 크기 제한을 초과했습니다.'));
          return;
        }
        let newline: number;
        while ((newline = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          try {
            const message = JSON.parse(line) as {
              event?: string;
              protocol?: number;
              id?: string;
              ok?: boolean;
              status?: unknown;
              error?: string;
            };
            if (message.status) this.current = stateSchema.parse(message.status);
            if (message.event === 'ready') {
              if (message.protocol !== 1) throw new Error('지원하지 않는 재생기 프로토콜입니다.');
              ready = true;
              this.sessionReady = true;
              clearTimeout(timer);
              resolve();
            }
            if (message.id) {
              const pending = this.pending.get(message.id);
              if (pending) {
                clearTimeout(pending.timer);
                this.pending.delete(message.id);
                if (message.ok) pending.resolve();
                else
                  pending.reject(
                    new AppError('PLAYER_FAILED', message.error ?? '재생 명령이 거부되었습니다.'),
                  );
              }
            }
            this.emit();
          } catch (error) {
            socket.destroy(error instanceof Error ? error : new Error(String(error)));
            return;
          }
        }
      });
      socket.on('error', (error) => {
        if (this.socket === socket) this.processError = error.message;
        if (!ready) reject(new AppError('PLAYER_FAILED', error.message));
      });
      socket.on('close', () => {
        clearTimeout(timer);
        if (this.socket === socket) {
          this.sessionReady = false;
          this.rejectPending('재생기 연결이 종료되었습니다.');
          this.emit();
        }
        if (!ready) reject(new AppError('PLAYER_FAILED', '재생기 준비 중 연결이 종료되었습니다.'));
      });
    });
  }
  private request(command: string, extra: Record<string, unknown> = {}): Promise<void> {
    if (this.pending.size >= 64)
      return Promise.reject(
        new AppError('INVALID_STATE', '재생 명령 처리 중입니다. 잠시 뒤 다시 시도하세요.'),
      );
    const socket = this.socket;
    if (!socket || !this.sessionReady)
      return Promise.reject(new AppError('PLAYER_FAILED', '재생기 연결이 준비되지 않았습니다.'));
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new AppError('PLAYER_FAILED', '재생 명령 응답 시간이 초과되었습니다.'));
      }, 20000);
      this.pending.set(id, { resolve, reject, timer });
      socket.write(JSON.stringify({ id, command, ...extra }) + '\n', (error) => {
        if (error) {
          const entry = this.pending.get(id);
          if (entry) {
            clearTimeout(entry.timer);
            this.pending.delete(id);
            entry.reject(error);
          }
        }
      });
    });
  }
  /** canonicalInput is only set by the main-process NAS service after bounded file validation. */
  open(
    itemId: string,
    inputPath: string,
    canonicalInput = false,
    verify: () => void = () => {},
    ticket = this.reserve(verify),
  ): Promise<PlayerStatus> {
    return ticket.commit(async (check) => {
      await this.closingTask;
      check();
      return this.openNow(itemId, inputPath, canonicalInput, () => {
        verify();
        check();
      });
    });
  }
  private async openNow(
    itemId: string,
    inputPath: string,
    canonicalInput = false,
    verify: () => void = () => {},
  ): Promise<PlayerStatus> {
    if (this.opening || this.stopping || this.disposed)
      throw new AppError('INVALID_STATE', '재생기를 여는 중이거나 종료 중입니다.');
    this.opening = true;
    const generation = ++this.playbackGeneration;
    const check = (): void => {
      verify();
      if (generation !== this.playbackGeneration || this.stopping || this.disposed)
        throw new AppError('INVALID_STATE', '재생 요청이 변경되거나 종료되었습니다.');
    };
    try {
      check();
      if (
        !path.isAbsolute(inputPath) ||
        (!canonicalInput && !(await fsp.stat(inputPath).catch(() => null))?.isFile())
      )
        throw new AppError('INPUT_MISSING');
      await this.start();
      check();
      // .NET expands Windows 8.3 names (JAMESH~1); use the same physical path for identity.
      const canonical = canonicalInput ? inputPath : await fsp.realpath(inputPath);
      check();
      this.known.set(path.resolve(canonical).toLowerCase(), itemId);
      while (this.known.size > 1000) {
        const oldest = this.known.keys().next().value;
        if (oldest === undefined) break;
        this.known.delete(oldest);
      }
      if (this.dsp) await this.request('dsp', { settings: this.dsp });
      check();
      await this.request('open', { path: canonical });
      check();
      return this.status();
    } finally {
      this.opening = false;
    }
  }
  async command(value: PlayerCommand): Promise<PlayerStatus> {
    if (value.command === 'stop') this.playback.cancel();
    if (this.disposed || this.stopping) throw new AppError('INVALID_STATE');
    if (value.command === 'preferences') await this.start();
    await this.request(value.command, 'value' in value ? { value: value.value } : {});
    return this.status();
  }
  /** Snapshot of the actual current source, including direct-NAS entries that reuse one item ID. */
  resolveOnlineSubtitleTarget(itemId: string): string {
    if (this.options.canAccess && !this.options.canAccess()) throw new AppError('AUTH_REQUIRED');
    const status = this.status();
    if (
      this.disposed ||
      this.stopping ||
      this.opening ||
      !this.current.path ||
      status.itemId !== itemId ||
      !status.running ||
      !status.ready ||
      !['Playing', 'Paused'].includes(status.state)
    )
      throw new AppError('INVALID_STATE', '자막을 적용할 영상을 먼저 재생하세요.');
    return this.current.path;
  }
  /** Main-process-only: trusted normalized SRT cache path; never a renderer-supplied filesystem target. */
  async loadOnlineSubtitle(
    itemId: string,
    subtitlePath: string,
    expectedMediaPath?: string,
  ): Promise<PlayerStatus> {
    const generation = this.playbackGeneration;
    const expected = expectedMediaPath ?? this.resolveOnlineSubtitleTarget(itemId);
    const checkCurrent = (): void => {
      if (this.options.canAccess && !this.options.canAccess()) throw new AppError('AUTH_REQUIRED');
      if (
        generation !== this.playbackGeneration ||
        this.resolveOnlineSubtitleTarget(itemId) !== expected
      )
        throw new AppError(
          'INVALID_STATE',
          '재생 영상이 변경되었거나 재생 중이 아닙니다. 자막을 적용하지 않았습니다.',
        );
    };
    checkCurrent();
    if (!path.isAbsolute(subtitlePath) || path.extname(subtitlePath).toLowerCase() !== '.srt')
      throw new AppError('INVALID_REQUEST');
    const info = await fsp.lstat(subtitlePath);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 8 * 1024 * 1024)
      throw new AppError('INVALID_REQUEST', '지원하는 SRT 자막 파일이 아닙니다.');
    const canonical = await fsp.realpath(subtitlePath);
    checkCurrent();
    await this.request('loadSubtitle', { path: canonical, expectedMediaPath: expected });
    checkCurrent();
    return this.status();
  }
  async setDualCaption(
    itemId: string,
    expectedMediaPath: string,
    caption: NativeDualCaption,
  ): Promise<PlayerStatus> {
    const generation = this.playbackGeneration;
    const check = (): void => {
      if (
        generation !== this.playbackGeneration ||
        this.resolveOnlineSubtitleTarget(itemId) !== expectedMediaPath
      )
        throw new AppError(
          'INVALID_STATE',
          '재생 영상이 변경되어 이중 자막을 적용하지 않았습니다.',
        );
    };
    check();
    const frame = dualCaptionSchema.safeParse(caption);
    if (!frame.success)
      throw new AppError('INVALID_REQUEST', '자막 길이·위치·글자 크기를 확인하세요.');
    await this.request('dualCaption', { expectedMediaPath, caption: frame.data });
    check();
    return this.status();
  }
  async close(): Promise<PlayerStatus> {
    this.playback.cancel();
    this.playbackGeneration++;
    if (!this.stopping) {
      this.stopping = true;
      this.closingTask = this.closeOwned().finally(() => {
        this.stopping = false;
      });
    }
    await this.closingTask;
    return this.status();
  }
  private async closeOwned(): Promise<void> {
    const child = this.child;
    if (!child) return;
    // EOF is the graceful shutdown signal even if an open/analysis request is still running.
    this.socket?.destroy();
    let timeout: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.closed,
        new Promise<void>((resolve) => {
          timeout = setTimeout(resolve, 12000);
        }),
      ]);
      if (this.child === child) {
        if (process.platform === 'win32' && child.pid)
          await new Promise<void>((resolve) => {
            execFile(
              path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'taskkill.exe'),
              ['/PID', String(child.pid), '/T', '/F'],
              { windowsHide: true },
              () => resolve(),
            );
          });
        else child.kill();
        await this.closed;
      }
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }
  async shutdown(): Promise<void> {
    this.disposed = true;
    await this.close();
    if (this.starting) await this.starting.catch(() => undefined);
  }
}
