import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { NativePlayerStatus } from '../../shared/types/domain';
import { AppError } from './AppError';

const PAYLOAD = [
  'PotXPlayer.exe',
  'avcodec-62.dll',
  'avformat-62.dll',
  'avutil-60.dll',
  'swscale-9.dll',
];

/** Owns only the player process started by this app; never searches/kills other Pot-X windows. */
export class NativePlayerService {
  private child: ChildProcess | null = null;
  private itemId: string | null = null;
  private error: string | null = null;
  private closed: Promise<void> = Promise.resolve();
  private stopFile: string | null = null;
  private opening = false;
  private playing = false;
  private disposed = false;

  constructor(
    private readonly options: {
      directory: string | null;
      tempRoot: string;
      platform?: string;
      canAccess?: () => boolean;
      changed: (status: NativePlayerStatus) => void;
    },
  ) {}

  status(): NativePlayerStatus {
    const windows = (this.options.platform ?? process.platform) === 'win32';
    const directory = this.options.directory;
    const available =
      windows &&
      directory !== null &&
      PAYLOAD.every((name) =>
        fs.statSync(path.join(directory, name), { throwIfNoEntry: false })?.isFile(),
      );
    return {
      available,
      running: this.child !== null,
      playing: this.playing,
      itemId: this.itemId,
      error: this.error,
      reason: !windows
        ? 'Pot-X는 현재 Windows에서만 사용할 수 있습니다.'
        : !available
          ? 'Pot-X 실행 파일 또는 DLL이 없습니다. 네이티브 모듈을 빌드하거나 앱을 다시 설치하세요.'
          : null,
    };
  }

  async open(itemId: string, inputPath: string): Promise<NativePlayerStatus> {
    if (this.options.canAccess && !this.options.canAccess()) throw new AppError('AUTH_REQUIRED');
    if (this.disposed || this.opening || this.child)
      throw new AppError('INVALID_STATE', '열려 있는 Pot-X 재생을 먼저 닫아주세요.');
    if (!this.status().available) throw new AppError('NATIVE_PLAYER_FAILED', this.status().reason);
    const directory = this.options.directory;
    if (directory === null) throw new AppError('NATIVE_PLAYER_FAILED');
    if (!path.isAbsolute(inputPath) || !fs.statSync(inputPath, { throwIfNoEntry: false })?.isFile())
      throw new AppError('INPUT_MISSING');
    this.opening = true;
    try {
      const work = path.join(this.options.tempRoot, `potx-${randomUUID()}`);
      fs.mkdirSync(work, { recursive: true });
      const report = path.join(work, 'report.txt');
      const ready = path.join(work, 'ready');
      this.stopFile = path.join(work, 'stop');
      const child = spawn(
        path.join(directory, 'PotXPlayer.exe'),
        [
          inputPath,
          '--exit-on-eof',
          '--report',
          report,
          '--stop-file',
          this.stopFile,
          '--ready-file',
          ready,
        ],
        { cwd: directory, shell: false, windowsHide: false, stdio: 'ignore' },
      );
      this.child = child;
      this.itemId = itemId;
      this.error = null;
      this.playing = false;
      const readiness = setInterval(() => {
        if (this.child === child && !this.playing && fs.existsSync(ready)) {
          this.playing = true;
          clearInterval(readiness);
          this.options.changed(this.status());
        }
      }, 100);
      readiness.unref();
      this.closed = new Promise<void>((resolve) => {
        child.once('close', (code) => {
          clearInterval(readiness);
          if (this.child === child) {
            if (code !== 0 && this.error === null) {
              let detail = `Pot-X가 종료 코드 ${String(code)}로 종료되었습니다.`;
              try {
                detail = /\nerror=(.*)/.exec(fs.readFileSync(report, 'utf8'))?.[1] || detail;
              } catch {
                /* Missing report e.g. loader failure. */
              }
              this.error = detail.slice(0, 1000);
            }
            this.child = null;
            this.itemId = null;
            this.stopFile = null;
            this.playing = false;
            try {
              fs.rmSync(work, { recursive: true, force: true });
            } catch {
              /* Locked diagnostics can be cleaned on a later launch. */
            }
            this.options.changed(this.status());
          }
          resolve();
        });
      });
      await new Promise<void>((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', (error) => {
          this.error = error.message;
          reject(new AppError('NATIVE_PLAYER_FAILED', error.message));
        });
      });
      this.options.changed(this.status());
      return this.status();
    } finally {
      this.opening = false;
    }
  }

  async stop(): Promise<NativePlayerStatus> {
    const child = this.child;
    if (!child) return this.status();
    if (this.stopFile) fs.writeFileSync(this.stopFile, 'stop', { flag: 'a' });
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.closed,
        new Promise<void>((resolve) => {
          timer = setTimeout(() => {
            if (this.child === child) child.kill();
            resolve();
          }, 3000);
        }),
      ]);
      await this.closed;
    } finally {
      if (timer) clearTimeout(timer);
    }
    return this.status();
  }

  async shutdown(): Promise<void> {
    this.disposed = true;
    await this.stop();
  }
}
