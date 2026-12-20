import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { Db } from '../../database/Database';
import type { LibraryService } from './LibraryService';
import type { MediaTokenRegistry } from './MediaTokenRegistry';
import type { PlayerStatus } from '../../../shared/types/domain';
import {
  guessMovieInfo,
  movieInfoSchema,
  type CinemaMovie,
  type CinemaQuery,
  type CinemaCatalog,
  type MovieInfo,
} from '../../../shared/cinema';
import { normalizeForCompare } from '../FileFinalizeService';
import { AppError } from '../AppError';
import { readBoundedFile, readMovieSidecar } from './movieSidecar';
import { MovieProvider } from './MovieProvider';
import type { NasCredentialPort } from '../NasCredentials';
import type { NextPlayerService } from '../NextPlayerService';
import type { CinemaImportState } from '../../../shared/cinema';

interface MovieRow {
  info_json: string | null;
  poster_file: string | null;
  watchlist: number;
  watched: number;
  position_ms: number;
  last_played_at: string | null;
}
export class CinemaService {
  readonly provider: MovieProvider;
  private closed = false;
  private readonly mutations = new Map<string, number>();
  private readonly progressAt = new Map<string, number>();
  private reads = 0;
  private readonly resuming = new Set<string>();
  private importing: CinemaImportState = {
    running: false,
    cancelled: false,
    completed: 0,
    total: 0,
    imported: 0,
    skipped: 0,
    current: '',
  };
  constructor(
    private readonly db: Db,
    private readonly library: LibraryService,
    private readonly tokens: MediaTokenRegistry,
    private readonly directory: string,
    secrets?: NasCredentialPort,
    private readonly canAccess: () => boolean = () => true,
    private readonly epoch: () => number = () => 0,
    fetcher?: typeof fetch,
    private readonly importChanged: (state: CinemaImportState) => void = () => {},
    private readonly beforePlay: (file: string) => Promise<void> = async () => {},
  ) {
    this.provider = new MovieProvider(db, secrets, () => this.access(), fetcher, epoch);
  }
  private access(): void {
    if (!this.canAccess()) throw new AppError('AUTH_REQUIRED');
    if (this.closed) throw new AppError('INVALID_STATE');
  }
  importStatus(): CinemaImportState {
    this.access();
    return { ...this.importing };
  }
  cancelImport(): CinemaImportState {
    this.access();
    this.importing.cancelled = true;
    this.importChanged({ ...this.importing });
    return this.importStatus();
  }
  startImport(ids: string[]): CinemaImportState {
    this.access();
    if (this.importing.running)
      throw new AppError('INVALID_STATE', '로컬 정보를 가져오는 중입니다.');
    const selected = [...new Set(ids)];
    if (!selected.length || selected.length > 200) throw new AppError('INVALID_REQUEST');
    for (const id of selected) this.key(id);
    const verify = this.lease();
    this.importing = {
      running: true,
      cancelled: false,
      completed: 0,
      total: selected.length,
      imported: 0,
      skipped: 0,
      current: '',
    };
    const run = async (): Promise<void> => {
      try {
        for (const id of selected) {
          if (this.importing.cancelled) break;
          verify();
          this.importing.current = this.library.get(id).fileName;
          this.importChanged({ ...this.importing });
          try {
            await this.sidecar(id);
            this.importing.imported++;
          } catch {
            this.importing.skipped++;
          }
          this.importing.completed++;
        }
      } catch {
        this.importing.cancelled = true;
      } finally {
        this.importing.running = false;
        this.importing.current = '';
        if (!this.closed && this.canAccess()) this.importChanged({ ...this.importing });
      }
    };
    void run();
    return this.importStatus();
  }
  private lease(): () => void {
    this.access();
    const epoch = this.epoch();
    return () => {
      this.access();
      if (epoch !== this.epoch()) throw new AppError('AUTH_REQUIRED');
    };
  }
  private key(id: string): string {
    this.access();
    const item = this.library.get(id);
    if (item.kind !== 'video') throw new AppError('INVALID_REQUEST');
    return normalizeForCompare(item.path);
  }
  private row(key: string): MovieRow | undefined {
    return this.db.prepare('SELECT * FROM cinema_movies WHERE path_key=?').get(key) as
      MovieRow | undefined;
  }
  get(id: string): CinemaMovie {
    const key = this.key(id),
      item = this.library.get(id),
      row = this.row(key);
    let info = guessMovieInfo(item.fileName);
    if (row?.info_json) {
      const parsed = movieInfoSchema.safeParse(JSON.parse(row.info_json));
      if (parsed.success) info = parsed.data;
    }
    const poster = row?.poster_file;
    return {
      item,
      info,
      posterUrl:
        poster && /^[a-f0-9]{64}\.(jpg|png|webp)$/.test(poster)
          ? this.tokens.issue(`cinema:${id}`, path.join(this.directory, poster))
          : null,
      watchlist: !!row?.watchlist,
      watched: !!row?.watched,
      positionMs: row?.position_ms ?? 0,
      lastPlayedAt: row?.last_played_at ?? null,
    };
  }
  query(q: CinemaQuery): CinemaCatalog {
    this.access();
    const clauses = ["i.kind='video'"],
      params: (string | number)[] = [];
    if (q.rootId) {
      clauses.push('i.root_id=?');
      params.push(q.rootId);
    }
    if (q.search) {
      clauses.push(
        "instr(lower(i.file_name||' '||coalesce(json_extract(m.info_json,'$.title'),'')||' '||coalesce(json_extract(m.info_json,'$.originalTitle'),'')),lower(?))>0",
      );
      params.push(q.search);
    }
    if (q.genre) {
      clauses.push("EXISTS(SELECT 1 FROM json_each(m.info_json,'$.genres') WHERE value=?)");
      params.push(q.genre);
    }
    if (q.shelf === 'continue')
      clauses.push('coalesce(m.position_ms,0)>=30000 AND coalesce(m.watched,0)=0');
    if (q.shelf === 'watchlist') clauses.push('m.watchlist=1');
    if (q.shelf === 'watched') clauses.push('m.watched=1');
    if (q.shelf === 'unwatched') clauses.push('coalesce(m.watched,0)=0');
    const from = `FROM library_items i LEFT JOIN cinema_movies m ON m.path_key=i.path_key WHERE ${clauses.join(' AND ')}`;
    const total = (
      this.db.prepare(`SELECT COUNT(*) AS total ${from}`).get(...params) as { total: number }
    ).total;
    const order =
      q.shelf === 'continue'
        ? 'm.last_played_at DESC'
        : q.sort === 'title'
          ? "coalesce(json_extract(m.info_json,'$.title'),i.file_name) COLLATE NOCASE ASC"
          : q.sort === 'year'
            ? "json_extract(m.info_json,'$.year') DESC"
            : 'i.indexed_at DESC,i.mtime_ms DESC';
    const rows = this.db
      .prepare(`SELECT i.id ${from} ORDER BY ${order},i.id LIMIT ? OFFSET ?`)
      .all(...params, q.limit, q.offset) as { id: string }[];
    const genres = (
      this.db
        .prepare(
          "SELECT DISTINCT j.value AS name FROM cinema_movies m JOIN library_items i ON i.path_key=m.path_key,json_each(m.info_json,'$.genres') j WHERE i.kind='video' ORDER BY name LIMIT 200",
        )
        .all() as { name: string }[]
    ).map((v) => v.name);
    return { movies: rows.map((v) => this.get(v.id)), total, genres };
  }
  save(id: string, info: MovieInfo): CinemaMovie {
    const key = this.key(id);
    this.bump(key);
    this.store(key, movieInfoSchema.parse({ ...info, source: 'manual', tmdbId: null }));
    return this.get(id);
  }
  flags(id: string, patch: { watchlist?: boolean; watched?: boolean }): CinemaMovie {
    const key = this.key(id);
    this.ensure(key);
    if (patch.watchlist !== undefined)
      this.db
        .prepare('UPDATE cinema_movies SET watchlist=? WHERE path_key=?')
        .run(Number(patch.watchlist), key);
    if (patch.watched !== undefined)
      this.db
        .prepare('UPDATE cinema_movies SET watched=?,position_ms=0 WHERE path_key=?')
        .run(Number(patch.watched), key);
    return this.get(id);
  }
  private ensure(key: string): void {
    this.db.prepare('INSERT OR IGNORE INTO cinema_movies(path_key) VALUES(?)').run(key);
  }
  private bump(key: string): number {
    const next = (this.mutations.get(key) ?? 0) + 1;
    this.mutations.set(key, next);
    return next;
  }
  private store(key: string, info: MovieInfo, poster?: string): void {
    this.ensure(key);
    this.db
      .prepare('UPDATE cinema_movies SET info_json=? WHERE path_key=?')
      .run(JSON.stringify(info), key);
    if (poster)
      this.db.prepare('UPDATE cinema_movies SET poster_file=? WHERE path_key=?').run(poster, key);
  }
  private async cache(buffer: Buffer): Promise<string> {
    const ext =
      buffer[0] === 0xff && buffer[1] === 0xd8
        ? 'jpg'
        : buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          ? 'png'
          : buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP'
            ? 'webp'
            : null;
    if (!ext || buffer.length > 8 * 1024 * 1024)
      throw new AppError('INVALID_REQUEST', 'JPG·PNG·WEBP 포스터(최대 8MiB)를 선택하세요.');
    const name = `${createHash('sha256').update(buffer).digest('hex')}.${ext}`;
    await fs.mkdir(this.directory, { recursive: true });
    await fs
      .writeFile(path.join(this.directory, name), buffer, { flag: 'wx' })
      .catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      });
    return name;
  }
  private async change(
    id: string,
    load: () => Promise<{ info?: MovieInfo; poster: Buffer | null }>,
  ): Promise<CinemaMovie> {
    const verify = this.lease(),
      key = this.key(id),
      revision = this.bump(key);
    if (this.reads >= 3) throw new AppError('INVALID_STATE', '다른 영화 정보를 처리 중입니다.');
    this.reads++;
    const operation = (async () => {
      const result = await load();
      verify();
      const poster = result.poster ? await this.cache(result.poster) : undefined;
      verify();
      if (this.mutations.get(key) !== revision)
        throw new AppError('INVALID_STATE', '더 최근 수정이 있어 이전 결과를 적용하지 않았습니다.');
      this.key(id);
      this.store(key, result.info ?? this.get(id).info, poster);
      return this.get(id);
    })().finally(() => {
      this.reads--;
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            if (this.mutations.get(key) === revision) this.bump(key);
            reject(
              new AppError(
                'INVALID_STATE',
                '포스터/영화 정보를 읽는 시간이 초과되었습니다. NAS 연결을 확인하세요.',
              ),
            );
          }, 15000);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  sidecar(id: string): Promise<CinemaMovie> {
    const item = this.get(id).item;
    return this.change(id, () => readMovieSidecar(item.path));
  }
  poster(id: string, file: string): Promise<CinemaMovie> {
    return this.change(id, async () => ({ poster: await readBoundedFile(file, 8 * 1024 * 1024) }));
  }
  async applyTmdb(id: string, movieId: number): Promise<CinemaMovie> {
    return this.change(id, () => this.provider.details(movieId));
  }
  async play(id: string, resume: boolean, player: NextPlayerService): Promise<PlayerStatus> {
    const verify = this.lease(),
      movie = this.get(id);
    if (movie.item.missing) throw new AppError('INPUT_MISSING');
    const ticket = player.reserve(verify);
    const position = resume && !movie.watched ? movie.positionMs : 0;
    if (position > 0) this.resuming.add(id);
    try {
      await this.beforePlay(movie.item.path);
      verify();
      await player.open(id, movie.item.path, false, verify, ticket);
      verify();
      if (position > 0) {
        const deadline = Date.now() + 15000;
        let seenTarget = false;
        while (Date.now() < deadline) {
          verify();
          ticket.verify();
          const status = player.status();
          if (status.itemId === id) seenTarget = true;
          if (seenTarget && status.itemId && status.itemId !== id)
            throw new AppError('INVALID_STATE', '재생 항목이 변경되었습니다.');
          if (status.state === 'Error') throw new AppError('PLAYER_FAILED');
          if (status.itemId === id && status.canSeek && status.durationMs > 0) {
            await player.command({
              command: 'seek',
              value: Math.max(0, Math.min(position, status.durationMs - 1000)),
            });
            return player.status();
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 100));
        }
        throw new AppError(
          'PLAYER_FAILED',
          '재생은 시작했지만 이어보기 위치를 적용하지 못했습니다.',
        );
      }
      return player.status();
    } finally {
      this.resuming.delete(id);
    }
  }
  recordPlayback(status: PlayerStatus): void {
    if (
      this.closed ||
      !this.canAccess() ||
      !status.itemId ||
      this.resuming.has(status.itemId) ||
      !['Playing', 'Paused', 'Ended'].includes(status.state) ||
      status.durationMs <= 0
    )
      return;
    try {
      const key = this.key(status.itemId),
        now = Date.now();
      if (status.state === 'Playing' && now - (this.progressAt.get(key) ?? 0) < 5000) return;
      this.progressAt.set(key, now);
      if (this.progressAt.size > 1000) {
        const first = this.progressAt.keys().next().value;
        if (first !== undefined) this.progressAt.delete(first);
      }
      const finished = status.state === 'Ended' || status.timeMs / status.durationMs >= 0.95;
      this.ensure(key);
      this.db
        .prepare(
          'UPDATE cinema_movies SET position_ms=?,watched=?,last_played_at=? WHERE path_key=?',
        )
        .run(
          finished ? 0 : Math.min(status.timeMs, status.durationMs),
          Number(finished),
          new Date(now).toISOString(),
          key,
        );
    } catch {
      /* A removed library root must not interrupt native playback. */
    }
  }
  shutdown(): void {
    this.closed = true;
    this.provider.shutdown();
  }
}
