import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { AuthStatus } from '../../shared/auth';
import { AppError } from './AppError';

const digestSchema = z
  .object({ salt: z.string().regex(/^[a-f0-9]{32}$/), hash: z.string().regex(/^[a-f0-9]{128}$/) })
  .strict();
const configSchema = z.discriminatedUnion('enabled', [
  z.object({ version: z.literal(1), enabled: z.literal(false) }).strict(),
  z
    .object({
      version: z.literal(1),
      enabled: z.literal(true),
      primary: digestSchema,
      cover: digestSchema,
    })
    .strict(),
]);
type Config = z.infer<typeof configSchema>;
type Digest = z.infer<typeof digestSchema>;
const disabled: Config = { version: 1, enabled: false };

function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(
      password,
      Buffer.from(salt, 'hex'),
      64,
      { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (error, key) => (error ? reject(error) : resolve(key)),
    ),
  );
}
async function makeDigest(password: string): Promise<Digest> {
  const salt = randomBytes(16).toString('hex');
  return { salt, hash: (await derive(password, salt)).toString('hex') };
}
async function matches(password: string, digest: Digest): Promise<boolean> {
  return timingSafeEqual(await derive(password, digest.salt), Buffer.from(digest.hash, 'hex'));
}

/** App privacy lock. Credentials are hashed; this does not encrypt media files or the library DB. */
export class AuthService {
  private config: Config;
  private broken = false;
  private mode: AuthStatus['view'];
  private busy = false;
  private failures = 0;
  private retryAt = 0;
  private generation = 0;
  constructor(
    private readonly file: string,
    private readonly changed: (status: AuthStatus, transition: boolean) => void = () => {},
    private readonly now = Date.now,
  ) {
    try {
      if (fs.existsSync(file) && fs.statSync(file).size > 8192)
        throw new Error('Invalid lock config');
      this.config = fs.existsSync(file)
        ? configSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')))
        : disabled;
    } catch {
      this.config = disabled;
      this.broken = true;
    }
    this.mode = this.config.enabled || this.broken ? 'locked' : 'workspace';
  }
  status(): AuthStatus {
    return {
      enabled: this.config.enabled || this.broken,
      view: this.mode,
      retryAfterMs: Math.max(0, this.retryAt - this.now()),
    };
  }
  get epoch(): number {
    return this.generation;
  }
  canRead(): boolean {
    return this.mode === 'workspace' && !this.broken;
  }
  requireAccess(): void {
    if (!this.canRead()) throw new AppError('AUTH_REQUIRED');
  }
  requireEpoch(epoch: number): void {
    this.requireAccess();
    if (epoch !== this.generation) throw new AppError('AUTH_REQUIRED');
  }
  private setView(view: AuthStatus['view']): void {
    const transition = this.mode !== view;
    this.mode = view;
    if (transition) this.generation++;
    this.changed(this.status(), transition);
  }
  private async exclusive<T>(operation: () => Promise<T>): Promise<T> {
    if (this.busy) throw new AppError('INVALID_STATE', '인증 요청을 처리하고 있습니다.');
    this.busy = true;
    try {
      return await operation();
    } finally {
      this.busy = false;
    }
  }
  private write(config: Config): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.${randomBytes(8).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(temp, JSON.stringify(config), { flag: 'wx', mode: 0o600 });
      fs.renameSync(temp, this.file);
    } finally {
      if (fs.existsSync(temp)) fs.unlinkSync(temp);
    }
    this.config = config;
  }
  async unlock(password: string): Promise<AuthStatus> {
    return this.exclusive(async () => {
      if (this.mode !== 'locked') throw new AppError('INVALID_STATE');
      if (this.broken)
        throw new AppError('AUTH_FAILED', '잠금 설정을 읽을 수 없습니다. 설정 파일을 확인하세요.');
      if (this.retryAt > this.now()) throw new AppError('AUTH_FAILED', '잠시 후 다시 시도하세요.');
      if (!this.config.enabled) {
        this.setView('workspace');
        return this.status();
      }
      // Always evaluate both hashes; no early comparison exposes which credential matched.
      const primary = await matches(password, this.config.primary);
      const cover = await matches(password, this.config.cover);
      if (!primary && !cover) {
        this.failures++;
        if (this.failures >= 5) {
          this.retryAt = this.now() + 30_000;
          this.failures = 0;
        }
        throw new AppError('AUTH_FAILED', '비밀번호를 확인하세요.');
      }
      this.failures = 0;
      this.retryAt = 0;
      this.setView(primary ? 'workspace' : 'cover');
      return this.status();
    });
  }
  lock(): AuthStatus {
    if (this.busy) throw new AppError('INVALID_STATE', '인증 요청을 처리하고 있습니다.');
    if (this.config.enabled || this.broken) this.setView('locked');
    return this.status();
  }
  private async verifyCurrent(password: string): Promise<void> {
    this.requireAccess();
    if (this.config.enabled && !(await matches(password, this.config.primary)))
      throw new AppError('AUTH_FAILED', '현재 비밀번호를 확인하세요.');
  }
  async configure(
    currentPassword: string,
    primaryPassword: string,
    coverPassword: string,
  ): Promise<AuthStatus> {
    return this.exclusive(async () => {
      await this.verifyCurrent(currentPassword);
      if (
        primaryPassword.length < 8 ||
        primaryPassword.length > 256 ||
        coverPassword.length < 8 ||
        coverPassword.length > 256 ||
        primaryPassword === coverPassword
      )
        throw new AppError('INVALID_REQUEST', '서로 다른 8~256자 비밀번호를 입력하세요.');
      const primary = await makeDigest(primaryPassword);
      const cover = await makeDigest(coverPassword);
      this.write({ version: 1, enabled: true, primary, cover });
      this.setView('workspace');
      return this.status();
    });
  }
  async disable(currentPassword: string): Promise<AuthStatus> {
    return this.exclusive(async () => {
      await this.verifyCurrent(currentPassword);
      this.write(disabled);
      this.setView('workspace');
      return this.status();
    });
  }
}
