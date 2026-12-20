import fsp from 'node:fs/promises';
import { isMusicFile } from '../../shared/music';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { MusicTrack } from '../../shared/music';
import type { MediaTokenRegistry } from './library/MediaTokenRegistry';
import { mimeOf } from './library/MediaTokenRegistry';
import type { NextPlayerService } from './NextPlayerService';
import { AppError } from './AppError';

export class MusicFiles {
  private files = new Map<
    string,
    { path: string; size: number; modified: number; track: MusicTrack }
  >();
  private generation = 0;
  constructor(
    private readonly tokens: MediaTokenRegistry,
    private readonly player: NextPlayerService,
  ) {}
  select(paths: string[], verify: () => void): MusicTrack[] {
    if (paths.length > 200)
      throw new AppError('INVALID_REQUEST', '한 번에 음악 파일 200개까지 열 수 있습니다.');
    const files = [...new Set(paths)].map((file) => {
      verify();
      const mime = mimeOf(file);
      if (!mime.startsWith('audio/') && path.extname(file).toLowerCase() !== '.wma')
        throw new AppError('UNSUPPORTED_INPUT', '음악 파일을 선택하세요.');
      const stat = fs.statSync(file);
      if (!stat.isFile()) throw new AppError('INPUT_UNREADABLE');
      return { id: randomUUID(), file, stat, mime };
    });
    verify();
    this.clear();
    return files.map(({ id, file, stat, mime }) => {
      const track: MusicTrack = {
        id,
        name: path.basename(file),
        url: this.tokens.issue(`music:${id}`, file, mime),
        size: stat.size,
        format: path.extname(file).slice(1).toUpperCase(),
      };
      this.files.set(id, { path: file, size: stat.size, modified: stat.mtimeMs, track });
      return track;
    });
  }
  get revision(): number {
    return this.generation;
  }
  cancel(): void {
    this.generation++;
  }
  async addFolder(
    folder: string,
    verify: () => void,
  ): Promise<{ tracks: MusicTrack[]; added: number }> {
    const epoch = ++this.generation,
      deadline = Date.now() + 60000;
    const check = (): void => {
      verify();
      if (epoch !== this.generation) throw new AppError('CANCELLED');
      if (Date.now() > deadline)
        throw new AppError(
          'INVALID_STATE',
          '폴더 탐색 시간이 초과되었습니다. 더 작은 폴더를 선택하세요.',
        );
    };
    check();
    const root = await fsp.realpath(folder);
    const known = new Set<string>();
    for (const entry of this.files.values()) {
      check();
      const real = await fsp.realpath(entry.path).catch(() => entry.path);
      check();
      known.add(this.pathKey(real));
    }
    const found: Array<{ file: string; size: number; modified: number }> = [];
    let visited = 0;
    const folders = [{ folder: root, depth: 0 }];
    while (folders.length) {
      check();
      const next = folders.pop();
      if (!next) break;
      const canonical = await fsp.realpath(next.folder);
      check();
      const relative = path.relative(root, canonical);
      if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
        continue;
      const children: string[] = [];
      const directory = await fsp.opendir(canonical);
      for await (const entry of directory) {
        check();
        if (++visited > 100000)
          throw new AppError(
            'INVALID_REQUEST',
            '폴더 항목이 너무 많습니다. 더 작은 폴더를 선택하세요.',
          );
        if (entry.isSymbolicLink()) continue;
        const file = path.join(canonical, entry.name);
        if (entry.isDirectory()) {
          if (next.depth >= 64)
            throw new AppError(
              'INVALID_REQUEST',
              '폴더가 너무 깊습니다. 하위 폴더를 직접 선택하세요.',
            );
          children.push(file);
        } else if (entry.isFile() && isMusicFile(entry.name)) {
          const real = await fsp.realpath(file);
          check();
          const rel = path.relative(root, real);
          if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) continue;
          const key = this.pathKey(real);
          if (known.has(key)) continue;
          if (known.size >= 5000)
            throw new AppError(
              'INVALID_REQUEST',
              '음악 목록은 최대 5,000곡까지 추가할 수 있습니다.',
            );
          const stat = await fsp.stat(real);
          check();
          if (!stat.isFile()) continue;
          known.add(key);
          found.push({ file: real, size: stat.size, modified: stat.mtimeMs });
        }
      }
      children.sort((a, b) => b.localeCompare(a, 'ko', { numeric: true }));
      folders.push(...children.map((folder) => ({ folder, depth: next.depth + 1 })));
    }
    check();
    found.sort((a, b) => a.file.localeCompare(b.file, 'ko', { numeric: true }));
    for (const entry of found) {
      const id = randomUUID();
      const track: MusicTrack = {
        id,
        name: path.basename(entry.file),
        size: entry.size,
        format: path.extname(entry.file).slice(1).toUpperCase(),
        url: this.tokens.issue('music:' + id, entry.file, mimeOf(entry.file)),
      };
      this.files.set(id, { path: entry.file, size: entry.size, modified: entry.modified, track });
    }
    return { tracks: [...this.files.values()].map((v) => v.track), added: found.length };
  }
  private pathKey(file: string): string {
    return process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file);
  }
  native(id: string, verify: () => void) {
    verify();
    const entry = this.files.get(id);
    if (!entry) throw new AppError('MEDIA_NOT_FOUND');
    const stat = fs.statSync(entry.path);
    if (stat.size !== entry.size || stat.mtimeMs !== entry.modified)
      throw new AppError('INPUT_CHANGED');
    return this.player.open(`music:${id}`, entry.path, false, () => {
      verify();
      if (this.files.get(id) !== entry) throw new AppError('CANCELLED');
    });
  }
  clear(): void {
    this.cancel();
    this.files.clear();
    this.tokens.revokePrefix('music:');
  }
}
