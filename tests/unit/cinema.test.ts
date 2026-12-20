import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { openDatabase, type Db } from '../../src/main/database/Database';
import { LibraryRepository } from '../../src/main/repositories/LibraryRepository';
import type { LibraryService } from '../../src/main/services/library/LibraryService';
import { CinemaService } from '../../src/main/services/library/CinemaService';
import {
  MediaTokenRegistry,
  tokenFromUrl,
} from '../../src/main/services/library/MediaTokenRegistry';
import { guessMovieInfo, cinemaQuerySchema, movieInfoSchema } from '../../src/shared/cinema';
import { parseMovieNfo } from '../../src/main/services/library/movieSidecar';
import { normalizeForCompare } from '../../src/main/services/FileFinalizeService';
import { invokeSchemas } from '../../src/shared/schemas/ipc.schemas';
import type { PlayerStatus } from '../../src/shared/types/domain';
import { PlaybackCoordinator } from '../../src/main/services/PlaybackCoordinator';
import type { NextPlayerService } from '../../src/main/services/NextPlayerService';
import type { NasCredentialPort } from '../../src/main/services/NasCredentials';
import { MovieProvider } from '../../src/main/services/library/MovieProvider';
let work: string,
  db: Db,
  repo: LibraryRepository,
  cinema: CinemaService,
  rootId: string,
  first: string,
  allowed: boolean,
  epoch: number;
const tokens = new MediaTokenRegistry();
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII=',
  'base64',
);
const query = (value: Record<string, unknown> = {}) => cinemaQuerySchema.parse(value);
const secrets: NasCredentialPort = {
  available: async () => true,
  encrypt: async (value) => Buffer.from(value).reverse(),
  decrypt: async (value) => Buffer.from(value).reverse().toString(),
  connect: async () => {},
};
function add(name: string): string {
  const id = randomUUID(),
    file = path.join(work, name);
  repo.upsertItem({
    id,
    rootId,
    path: file,
    pathKey: normalizeForCompare(file),
    parentDir: work,
    parentDirKey: normalizeForCompare(work),
    fileName: name,
    kind: 'video',
    sizeBytes: 4,
    mtimeMs: 1,
    width: 1920,
    height: 1080,
    durationSec: 600,
    videoCodec: 'h264',
    audioCodec: 'aac',
    container: 'mp4',
    probeJson: null,
    indexedAt: new Date().toISOString(),
    errorCode: null,
  });
  return id;
}
function status(timeMs: number, state: PlayerStatus['state'] = 'Paused'): PlayerStatus {
  return {
    itemId: first,
    timeMs,
    durationMs: 600000,
    state,
    available: true,
    running: true,
    ready: true,
    canSeek: true,
    fileName: 'movie.mp4',
    processId: 1,
    rate: 1,
    volume: 80,
    muted: false,
    playedAudioBuffers: 1,
    displayedPictures: 1,
    error: null,
    reason: null,
  };
}
function service(fetcher?: typeof fetch): CinemaService {
  return new CinemaService(
    db,
    {
      get: (id: string) => {
        const item = repo.getItem(id);
        if (!item) throw Error('Missing item');
        return item;
      },
    } as LibraryService,
    tokens,
    path.join(work, 'cache'),
    secrets,
    () => allowed,
    () => epoch,
    fetcher,
  );
}
beforeEach(async () => {
  work = await fs.mkdtemp(path.join(os.tmpdir(), 'vslim-cinema-'));
  db = openDatabase(':memory:');
  repo = new LibraryRepository(db);
  rootId = randomUUID();
  allowed = true;
  epoch = 1;
  repo.insertRoot({
    id: rootId,
    path: work,
    pathKey: normalizeForCompare(work),
    includeSubfolders: true,
    addedAt: new Date().toISOString(),
  });
  first = add('My.Movie.2021.1080p.mp4');
  await fs.writeFile(path.join(work, 'My.Movie.2021.1080p.mp4'), 'keep');
  cinema = service();
});
afterEach(async () => {
  cinema.shutdown();
  db.close();
  vi.restoreAllMocks();
  vi.useRealTimers();
  const resolved = path.resolve(work);
  if (
    path.dirname(resolved) !== path.resolve(os.tmpdir()) ||
    !path.basename(resolved).startsWith('vslim-cinema-')
  )
    throw Error('Unsafe cleanup');
  await fs.rm(resolved, { recursive: true, force: true });
});
it('guesses titles and reads bounded text-only NFO while rejecting external entities', () => {
  expect(guessMovieInfo('Arrival.2016.2160p.mkv')).toMatchObject({ title: 'Arrival', year: 2016 });
  expect(
    parseMovieNfo(
      '<movie><title>내 영화 &amp; 나</title><genre>드라마</genre><actor><name>배우</name></actor></movie>',
      guessMovieInfo('a.mp4'),
    ),
  ).toMatchObject({ title: '내 영화 & 나', cast: ['배우'], genres: ['드라마'], source: 'nfo' });
  expect(() =>
    parseMovieNfo(
      '<!DOCTYPE movie [<!ENTITY x SYSTEM "file:///secret">]><movie><title>&x;</title></movie>',
      guessMovieInfo('a.mp4'),
    ),
  ).toThrow();
});
it('persists movie edits and flags, searches metadata and filters before pagination', () => {
  cinema.save(
    first,
    movieInfoSchema.parse({ title: '도착', originalTitle: 'Arrival', year: 2016, genres: ['SF'] }),
  );
  for (let n = 0; n < 65; n++) add(`video-${n}.mp4`);
  cinema.flags(first, { watchlist: true });
  expect(cinema.query(query({ search: 'Arrival', limit: 1 }))).toMatchObject({
    total: 1,
    movies: [{ info: { title: '도착' } }],
  });
  expect(cinema.query(query({ genre: 'SF', shelf: 'watchlist' })).total).toBe(1);
  expect(cinema.query(query({ limit: 1 })).total).toBe(66);
  cinema.shutdown();
  cinema = service();
  expect(cinema.get(first).info.title).toBe('도착');
  expect(cinema.get(first).watchlist).toBe(true);
});
it('copies sidecar poster into local cache, preserves source bytes and rejects ambiguous folder NFO', async () => {
  const source = path.join(work, 'My.Movie.2021.1080p.mp4');
  await fs.writeFile(
    path.join(work, 'movie.nfo'),
    '<movie><title>오프라인 영화</title><year>2021</year></movie>',
  );
  await fs.writeFile(path.join(work, 'poster.png'), png);
  const before = await fs.readFile(source);
  const movie = await cinema.sidecar(first);
  expect(movie.info.title).toBe('오프라인 영화');
  const entry = tokens.resolve(tokenFromUrl(movie.posterUrl ?? '') ?? '');
  expect(entry?.path).toContain(path.join(work, 'cache'));
  expect(await fs.readFile(entry?.path ?? '')).toEqual(png);
  expect(await fs.readFile(source)).toEqual(before);
  await fs.writeFile(path.join(work, 'other.mp4'), 'another');
  await expect(cinema.sidecar(first)).rejects.toThrow();
  expect(cinema.get(first).info.title).toBe('오프라인 영화');
});
it('records continue watching and restores native seek, then marks completion without resetting on stop', async () => {
  cinema.recordPlayback(status(75000));
  expect(cinema.query(query({ shelf: 'continue' })).total).toBe(1);
  const seek = vi.fn();
  const player = {
    reserve: () => new PlaybackCoordinator().begin(),
    open: vi.fn(async () => status(0, 'Playing')),
    status: () => status(0, 'Playing'),
    command: seek.mockResolvedValue(status(75000, 'Playing')),
  } as unknown as NextPlayerService;
  await cinema.play(first, true, player);
  expect(seek).toHaveBeenCalledWith({ command: 'seek', value: 75000 });
  cinema.recordPlayback(status(0, 'Stopped'));
  expect(cinema.get(first).positionMs).toBe(75000);
  cinema.recordPlayback(status(590000, 'Ended'));
  expect(cinema.get(first)).toMatchObject({ watched: true, positionMs: 0 });
  expect(cinema.query(query({ shelf: 'continue' })).total).toBe(0);
});
it('keeps TMDB opt-in and encrypted token private; only fixed API/image hosts are used', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(
      JSON.stringify({
        results: [{ id: 11, title: '영화', release_date: '2020-01-01', overview: '줄거리' }],
      }),
      { status: 200 },
    ),
  );
  cinema.shutdown();
  cinema = service(fetcher);
  await expect(cinema.provider.search('영화')).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
  await cinema.provider.configure(true, 'test-private-token');
  expect(JSON.stringify(db.prepare('SELECT value_json FROM settings').all())).not.toContain(
    'test-private-token',
  );
  expect(await cinema.provider.search('영화')).toMatchObject([{ id: 11, year: 2020 }]);
  expect(fetcher.mock.calls[0]?.[0]).toMatch(/^https:\/\/api.themoviedb.org\/3\/search\/movie/);
  expect(cinema.provider.status()).toEqual({ enabled: true, configured: true });
  await cinema.provider.configure(false);
  expect(cinema.provider.status()).toEqual({ enabled: false, configured: false });
});
it('never publishes a delayed provider result over newer edits or after access changes', async () => {
  let finish: (response: Response) => void = () => {};
  const fetcher = vi.fn<typeof fetch>().mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  cinema.shutdown();
  cinema = service(fetcher);
  await cinema.provider.configure(true, 'test-private-token');
  const pending = cinema.applyTmdb(first, 11);
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalled());
  cinema.save(first, movieInfoSchema.parse({ title: '보존할 수정' }));
  finish(
    new Response(
      JSON.stringify({
        id: 11,
        title: '오래된 결과',
        genres: [],
        credits: { cast: [], crew: [] },
        poster_path: 'https://evil.example/a.jpg',
      }),
      { status: 200 },
    ),
  );
  await expect(pending).rejects.toThrow();
  expect(cinema.get(first).info.title).toBe('보존할 수정');
  allowed = false;
  expect(() => cinema.query(query())).toThrow();
  expect(() => cinema.flags(first, { watched: true })).toThrow();
  expect(invokeSchemas['cinema:poster'].safeParse({ id: first, path: 'C:\\secret' }).success).toBe(
    false,
  );
});

it('imports a bounded local batch with progress and preserves edits for poster-only imports', async () => {
  const second = add('Other.mp4');
  cinema.save(first, movieInfoSchema.parse({ title: '수동 제목 유지' }));
  await fs.writeFile(path.join(work, 'My.Movie.2021.1080p-poster.png'), png);
  cinema.startImport([first, second]);
  await vi.waitFor(() => expect(cinema.importStatus().running).toBe(false));
  expect(cinema.importStatus()).toMatchObject({ completed: 2, imported: 1, skipped: 1 });
  expect(cinema.get(first).info.title).toBe('수동 제목 유지');
});
it('does not save a token after the authorization epoch changes during encryption', async () => {
  let finish: (value: Buffer) => void = () => {};
  const encrypt = vi.fn<NasCredentialPort['encrypt']>(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const provider = new MovieProvider(
    db,
    { ...secrets, encrypt },
    () => {},
    fetch,
    () => epoch,
  );
  const pending = provider.configure(true, 'test-private-token');
  await vi.waitFor(() => expect(encrypt).toHaveBeenCalled());
  epoch++;
  finish(Buffer.from('encrypted'));
  await expect(pending).rejects.toThrow();
  expect(provider.status()).toEqual({ enabled: false, configured: false });
  provider.shutdown();
});
