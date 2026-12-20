import type { Db } from '../database/Database';
import { AppError } from './AppError';
import { z } from 'zod';

export const nasLoginSchema = z
  .object({
    username: z
      .string()
      .trim()
      .min(1)
      .max(256)
      .refine((v) => !Array.from(v).some((c) => c.charCodeAt(0) < 32)),
    password: z
      .string()
      .min(1)
      .max(1024)
      .refine((v) => !v.includes('\0')),
  })
  .strict();
const storedSchema = nasLoginSchema.extend({ root: z.string(), version: z.literal(1) }).strict();
export interface NasCredentialPort {
  available: () => Promise<boolean>;
  encrypt: (value: string) => Promise<Buffer>;
  decrypt: (value: Buffer) => Promise<string>;
  connect: (root: string, username: string, password: string) => Promise<void>;
  canAccess?: () => boolean;
}

/** Only ciphertext is persisted; plaintext passwords never have a renderer read API. */
export class NasCredentials {
  private readonly generations = new Map<string, number>();
  constructor(
    private readonly db: Db,
    private readonly port: NasCredentialPort,
  ) {}
  private key(id: string): string {
    return `nas-secret:${id}`;
  }
  private check(): void {
    if (this.port.canAccess && !this.port.canAccess()) throw new AppError('AUTH_REQUIRED');
  }
  private async read(id: string, root: string): Promise<z.infer<typeof storedSchema> | null> {
    this.check();
    const row = this.db
      .prepare('SELECT value_json FROM settings WHERE key = ?')
      .get(this.key(id)) as { value_json: string } | undefined;
    if (!row) return null;
    try {
      if (row.value_json.length > 32768 || !(await this.port.available()))
        throw new Error('Unavailable');
      const value = storedSchema.parse(
        JSON.parse(await this.port.decrypt(Buffer.from(row.value_json, 'base64'))),
      );
      if (value.root.toLowerCase() !== root.toLowerCase()) throw new Error('Different share');
      this.check();
      return value;
    } catch {
      throw new AppError(
        'INVALID_STATE',
        '저장된 NAS 로그인 정보를 읽을 수 없습니다. 로그인 정보를 다시 저장하세요.',
      );
    }
  }
  async status(id: string, root: string): Promise<{ saved: boolean; username: string }> {
    const value = await this.read(id, root);
    return { saved: !!value, username: value?.username ?? '' };
  }
  async save(
    id: string,
    root: string,
    username: string,
    password: string,
    isCurrent: () => boolean = () => true,
  ): Promise<void> {
    this.check();
    if (!isCurrent())
      throw new AppError('INVALID_STATE', 'NAS 연결이 변경되었거나 요청 시간이 초과되었습니다.');
    const parsed = nasLoginSchema.safeParse({ username, password });
    if (!parsed.success)
      throw new AppError('INVALID_REQUEST', 'NAS 아이디와 비밀번호 형식을 확인하세요.');
    const generation = (this.generations.get(id) ?? 0) + 1;
    this.generations.set(id, generation);
    let encrypted: Buffer;
    try {
      if (!(await this.port.available())) throw new Error('Unavailable');
      encrypted = await this.port.encrypt(JSON.stringify({ ...parsed.data, root, version: 1 }));
    } catch {
      throw new AppError(
        'INVALID_STATE',
        'Windows 보안 저장소를 사용할 수 없어 로그인 정보를 저장하지 않았습니다.',
      );
    }
    this.check();
    if (this.generations.get(id) !== generation || !isCurrent())
      throw new AppError('INVALID_STATE', 'NAS 로그인 정보가 변경되었습니다. 다시 시도하세요.');
    this.db
      .prepare(
        'INSERT INTO settings (key,value_json) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json',
      )
      .run(this.key(id), encrypted.toString('base64'));
  }
  remove(id: string): void {
    this.generations.set(id, (this.generations.get(id) ?? 0) + 1);
    this.db.prepare('DELETE FROM settings WHERE key = ?').run(this.key(id));
  }
  async connect(id: string, root: string): Promise<void> {
    const generation = this.generations.get(id) ?? 0;
    const value = await this.read(id, root);
    if (!value) return;
    this.check();
    if ((this.generations.get(id) ?? 0) !== generation)
      throw new AppError('INVALID_STATE', '로그인 정보가 변경되었습니다. 다시 연결하세요.');
    await this.port.connect(root, value.username, value.password);
  }
}
