import { isMusicFile } from '../../shared/music';
import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import fs from 'node:fs/promises';
import { isIP } from 'node:net';
import path from 'node:path';
import type { Db } from '../database/Database';
import { AppError } from './AppError';
import type { NasCredentials } from './NasCredentials';
import {
  nasKind,
  normalizeNasPath,
  validNasRelative,
  type NasConnection,
  type NasListing,
} from '../../shared/nas';

/** Internal addresses only; SMB authentication is delegated to Windows. */
export function isLanAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number);
    return (
      a === 10 ||
      (a === 172 && (b ?? -1) >= 16 && (b ?? -1) <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      a === 127
    );
  }
  return (
    isIP(address) === 6 &&
    (/^f[cd]/i.test(address) || /^fe[89ab]/i.test(address) || address === '::1')
  );
}

export interface NasIo {
  resolve: (host: string) => Promise<string[]>;
  realpath: (value: string) => Promise<string>;
  directory: (value: string) => AsyncIterable<{ name: string; directory: boolean; file: boolean }>;
  isFile: (value: string) => Promise<boolean>;
}

const defaultIo: NasIo = {
  resolve: async (host) => (await lookup(host, { all: true })).map((entry) => entry.address),
  realpath: (value) => fs.realpath(value),
  directory: async function* (value) {
    const dir = await fs.opendir(value);
    for await (const item of dir) {
      yield { name: item.name, directory: item.isDirectory(), file: item.isFile() };
    }
  },
  isFile: async (value) => (await fs.stat(value)).isFile(),
};

export class NasService {
  private active = 0;
  constructor(
    private readonly db: Db,
    private readonly io: NasIo = defaultIo,
    private readonly timeoutMs = 12_000,
    private readonly credentials?: NasCredentials,
  ) {}

  list(): NasConnection[] {
    const row = this.db.prepare('SELECT value_json FROM settings WHERE key = ?').get('nas') as
      { value_json: string } | undefined;
    if (!row) return [];
    try {
      const values: unknown = JSON.parse(row.value_json);
      if (!Array.isArray(values)) return [];
      return values
        .slice(0, 32)
        .filter((entry: unknown): entry is NasConnection => {
          if (!entry || typeof entry !== 'object') return false;
          const v = entry as Record<string, unknown>;
          try {
            return (
              typeof v.id === 'string' &&
              /^[0-9a-f-]{36}$/.test(v.id) &&
              typeof v.name === 'string' &&
              v.name.length > 0 &&
              v.name.length <= 80 &&
              typeof v.path === 'string' &&
              normalizeNasPath(v.path) === v.path
            );
          } catch {
            return false;
          }
        })
        .map(({ id, name, path: root }) => ({ id, name, path: root }));
    } catch {
      return [];
    }
  }

  save(name: string, input: string): NasConnection {
    let root: string;
    try {
      root = normalizeNasPath(input);
    } catch (e) {
      throw new AppError('INVALID_REQUEST', (e as Error).message);
    }
    if (!name.trim() || name.trim().length > 80) throw new AppError('INVALID_REQUEST');
    const all = this.list();
    const existing = all.find((v) => v.path.toLowerCase() === root.toLowerCase());
    const value = { id: existing?.id ?? randomUUID(), name: name.trim(), path: root };
    if (existing) all[all.indexOf(existing)] = value;
    else {
      if (all.length >= 32)
        throw new AppError('INVALID_REQUEST', 'NAS 연결은 최대 32개까지 등록할 수 있습니다.');
      all.push(value);
    }
    this.write(all);
    return value;
  }

  remove(id: string): boolean {
    const all = this.list();
    const next = all.filter((v) => v.id !== id);
    if (next.length !== all.length) this.credentials?.remove(id);
    this.write(next);
    return next.length !== all.length;
  }

  private write(all: NasConnection[]): void {
    this.db
      .prepare(
        'INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json',
      )
      .run('nas', JSON.stringify(all));
  }

  private async lanRoot(id: string, authenticate = true): Promise<string> {
    const value = this.list().find((v) => v.id === id);
    if (!value) throw new AppError('INVALID_REQUEST', '등록된 NAS 연결을 선택하세요.');
    const host = value.path.split('\\')[2] ?? '';
    const addresses = isIP(host) ? [host] : await this.io.resolve(host);
    if (addresses.length === 0 || addresses.some((a) => !isLanAddress(a)))
      throw new AppError(
        'INVALID_REQUEST',
        '내부망 주소만 지원합니다. NAS의 내부 IP 주소를 입력하세요.',
      );
    if (authenticate) await this.credentials?.connect(id, value.path);
    return value.path;
  }

  private connection(id: string): NasConnection {
    const value = this.list().find((v) => v.id === id);
    if (!value) throw new AppError('INVALID_REQUEST', '등록된 NAS 연결을 선택하세요.');
    return value;
  }
  credentialStatus(id: string): Promise<{ saved: boolean; username: string }> {
    const value = this.connection(id);
    return (
      this.credentials?.status(id, value.path) ?? Promise.resolve({ saved: false, username: '' })
    );
  }
  saveCredentials(
    id: string,
    username: string,
    password: string,
  ): Promise<{ saved: boolean; username: string }> {
    const expiresAt = Date.now() + this.timeoutMs;
    return this.bounded(async () => {
      if (!this.credentials)
        throw new AppError('INVALID_STATE', '이 환경에서는 NAS 로그인 정보를 저장할 수 없습니다.');
      const root = await this.lanRoot(id, false);
      await this.credentials.save(
        id,
        root,
        username,
        password,
        () =>
          Date.now() < expiresAt &&
          this.list().some((v) => v.id === id && v.path.toLowerCase() === root.toLowerCase()),
      );
      return this.credentials.status(id, root);
    });
  }
  removeCredentials(id: string): { removed: boolean } {
    this.connection(id);
    this.credentials?.remove(id);
    return { removed: true };
  }

  /** Keep the slot until underlying OS I/O ends, including after timeout. Never accumulate stuck retries. */
  private async bounded<T>(run: () => Promise<T>): Promise<T> {
    if (this.active >= 4)
      throw new AppError('INVALID_STATE', 'NAS 응답을 기다리고 있습니다. 잠시 후 다시 시도하세요.');
    this.active++;
    const operation = Promise.resolve()
      .then(run)
      .finally(() => {
        this.active--;
      });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new AppError(
                  'INVALID_STATE',
                  'NAS 응답 시간이 초과되었습니다. 연결 상태를 확인하고 다시 연결하세요.',
                ),
              ),
            this.timeoutMs,
          );
        }),
      ]);
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw new AppError(
        'INVALID_STATE',
        'NAS에 접근할 수 없습니다. 내부망 연결·공유 폴더·Windows 로그인 권한을 확인하세요.',
      );
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async target(root: string, relative: string): Promise<string> {
    if (!validNasRelative(relative))
      throw new AppError('INVALID_REQUEST', '잘못된 NAS 내부 경로입니다.');
    const canonicalRoot = await this.io.realpath(root);
    const canonical = await this.io.realpath(path.win32.join(root, relative));
    const rel = path.win32.relative(canonicalRoot, canonical);
    if (rel === '..' || rel.startsWith('..\\') || path.win32.isAbsolute(rel))
      throw new AppError('INVALID_REQUEST', '등록된 공유 폴더 밖으로 이동할 수 없습니다.');
    return canonical;
  }

  browse(id: string, relative: string, offset: number): Promise<NasListing> {
    return this.bounded(async () => {
      const root = await this.lanRoot(id);
      const target = await this.target(root, relative);
      const entries: NasListing['entries'] = [];
      let visited = 0;
      // OS enumeration order; pagination bounds both memory and each request's scan.
      for await (const item of this.io.directory(target)) {
        if (visited++ < offset) continue;
        if (visited > offset + 500) return { entries, nextOffset: offset + 500 };
        if (!validNasRelative(item.name) || item.name.includes('\\')) continue;
        const kind = item.directory ? 'folder' : item.file ? nasKind(item.name) : null;
        if (kind)
          entries.push({
            name: item.name,
            relativePath: relative ? `${relative}\\${item.name}` : item.name,
            kind,
          });
      }
      return { entries, nextOffset: null };
    });
  }

  video(id: string, relative: string): Promise<string> {
    return this.bounded(async () => {
      if (nasKind(relative) !== 'video')
        throw new AppError('INVALID_REQUEST', '영상 파일을 선택하세요.');
      const target = await this.target(await this.lanRoot(id), relative);
      if (!(await this.io.isFile(target)))
        throw new AppError('INVALID_REQUEST', '영상 파일이 아닙니다.');
      return target;
    });
  }

  audio(id: string, relative: string): Promise<string> {
    return this.bounded(async () => {
      if (!isMusicFile(relative)) throw new AppError('INVALID_REQUEST', '음악 파일을 선택하세요.');
      const target = await this.target(await this.lanRoot(id), relative);
      if (!(await this.io.isFile(target))) throw new AppError('INPUT_UNREADABLE');
      return target;
    });
  }

  folder(id: string, relative: string): Promise<string> {
    return this.bounded(async () => {
      const target = await this.target(await this.lanRoot(id), relative);
      // Opening the directory verifies access; return closes the handle even for nonempty folders.
      const iterator = this.io.directory(target)[Symbol.asyncIterator]();
      try {
        await iterator.next();
      } finally {
        await iterator.return?.();
      }
      return target;
    });
  }

  /** Windows Explorer handles credential prompts, including the existing Windows credential store. */
  managementRoot(id: string): Promise<string> {
    return this.bounded(() => this.lanRoot(id));
  }

  explorerPath(id: string): Promise<string> {
    return this.bounded(() => this.lanRoot(id, false));
  }
}
