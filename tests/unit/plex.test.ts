import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { openDatabase, type Db } from '../../src/main/database/Database';
import { PlexService } from '../../src/main/services/plex/PlexService';
import { mapPlexFile } from '../../src/main/services/plex/plexPath';
import {
  MediaTokenRegistry,
  tokenFromUrl,
} from '../../src/main/services/library/MediaTokenRegistry';
import { normalizePlexServer, plexConfigSchema } from '../../src/shared/plex';
import type { PlayerStatus } from '../../src/shared/types/domain';
let db: Db, service: PlexService, directory: string, allowed: boolean, epoch: number;
let fetcher: ReturnType<typeof vi.fn<typeof fetch>>, tokens: MediaTokenRegistry;
let play: ReturnType<
  typeof vi.fn<
    (id: string, relative: string, position: number, verify: () => void) => Promise<PlayerStatus>
  >
>;
const nasId = randomUUID();
const href = (input: Parameters<typeof fetch>[0]): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
const config = {
  enabled: true,
  serverUrl: 'http://192.168.1.10:32400',
  token: 'private-plex-token',
  mappings: [{ serverPrefix: '/volume1/video', nasId }],
};
const meta = {
  ratingKey: '42',
  type: 'movie',
  title: 'Fixture movie',
  summary: '<b>Plain text</b>',
  guid: 'plex://movie/fixture',
  thumb: '/library/metadata/42/thumb/123',
  duration: 60000,
  viewOffset: 12000,
  viewCount: 0,
  Media: [{ Part: [{ file: '/volume1/video/Movies/fixture.mkv' }] }],
};
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nm9kAAAAASUVORK5CYII=',
  'base64',
);
const json = (value: unknown): Response =>
  new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
beforeEach(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'plex-unit-'));
  db = openDatabase(':memory:');
  allowed = true;
  epoch = 1;
  tokens = new MediaTokenRegistry();
  play = vi.fn(async () => ({ state: 'Playing' }) as PlayerStatus);
  fetcher = vi.fn<typeof fetch>().mockImplementation(async (input) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    if (url.pathname === '/identity')
      return json({ MediaContainer: { machineIdentifier: 'fixture-server', version: '1.43.0.1' } });
    if (url.pathname === '/library/sections')
      return json({
        MediaContainer: {
          Directory: [
            { key: '1', type: 'movie', title: 'Movies', Location: [{ path: '/volume1/video' }] },
          ],
        },
      });
    if (url.pathname === '/library/sections/1/all')
      return json({ MediaContainer: { Metadata: [meta], totalSize: 25, offset: 0 } });
    if (url.pathname === '/library/metadata/42')
      return json({ MediaContainer: { Metadata: [meta] } });
    if (url.pathname === meta.thumb) return new Response(png);
    if (url.pathname === '/:/scrobble' || url.pathname === '/:/unscrobble')
      return new Response(null, { status: 200 });
    throw Error('Unexpected fixture URL');
  });
  service = new PlexService(
    db,
    {
      available: async () => true,
      encrypt: async (value) => Buffer.from(value).reverse(),
      decrypt: async (value) => Buffer.from(value).reverse().toString(),
    },
    tokens,
    directory,
    { play },
    () => allowed,
    () => epoch,
    fetcher,
  );
});
afterEach(async () => {
  await service.shutdown();
  db.close();
  await fs.rm(directory, { recursive: true, force: true });
});
async function catalog() {
  const status = await service.configure(config);
  const libraries = await service.sections(status.context);
  const page = await service.list({
    context: status.context,
    libraryId: libraries[0]!.id,
    search: '',
    offset: 0,
  });
  return { status, page, item: page.items[0]! };
}
it('keeps early scroll items playable beyond a thousand works without retaining full metadata capabilities', async () => {
  const original = fetcher.getMockImplementation()!;
  fetcher.mockImplementation(async (input, init) => {
    const url = new URL(href(input));
    const offset = Number(new Headers(init?.headers).get('X-Plex-Container-Start') ?? 0);
    if (url.pathname === '/library/sections/1/all' && offset > 0)
      return json({
        MediaContainer: {
          offset,
          totalSize: 3000,
          Metadata: Array.from({ length: 500 }, (_, index) => ({
            ...meta,
            ratingKey: String(10000 + offset + index),
            guid: 'plex://movie/' + String(offset + index),
          })),
        },
      });
    return original(input, init);
  });
  const { status, item } = await catalog();
  for (const offset of [1, 501, 1001])
    await service.list({ context: status.context, libraryId: '1', search: '', offset });
  await expect(service.play(status.context, item.id, true)).resolves.toMatchObject({
    state: 'Playing',
  });
  const first = await service.list({
    context: status.context,
    libraryId: '1',
    search: '',
    offset: 0,
  });
  expect(first.items[0]?.id).toBe(item.id);
});
it('is opt-in, encrypts the token and refuses forwarding an old token to another server', async () => {
  expect((await service.status()).enabled).toBe(false);
  expect(fetcher).not.toHaveBeenCalled();
  const status = await service.configure(config);
  expect(JSON.stringify(db.prepare('SELECT * FROM settings').all())).not.toContain(config.token);
  expect(JSON.stringify(status)).not.toContain(config.token);
  await service.configure({
    enabled: true,
    serverUrl: config.serverUrl,
    mappings: config.mappings,
  });
  await expect(
    service.configure({ enabled: true, serverUrl: 'http://192.168.1.11:32400' }),
  ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  await service.configure({ enabled: false });
  expect((await service.status()).configured).toBe(false);
  expect(db.prepare("SELECT * FROM settings WHERE key='plex-secret'").get()).toBeUndefined();
});
it('uses documented JSON APIs, bounded pagination and header-only credentials', async () => {
  const { page, item } = await catalog();
  expect(page.total).toBe(25);
  expect(page.nextOffset).toBe(1);
  expect(item.title).toBe(meta.title);
  expect(item.positionMs).toBe(12000);
  expect(JSON.stringify(page)).not.toContain('/volume1');
  for (const [url, options] of fetcher.mock.calls) {
    expect(href(url)).toMatch(/^http:\/\/192\.168\.1\.10:32400\//);
    expect(href(url)).not.toContain(config.token);
    expect(options?.headers).toMatchObject({
      'X-Plex-Token': config.token,
      Accept: 'application/json',
    });
    expect(options?.redirect).toBe('error');
  }
  expect(fetcher.mock.calls.at(-1)?.[1]?.headers).toMatchObject({
    'X-Plex-Container-Start': '0',
    'X-Plex-Container-Size': '24',
  });
});
it('proxies validated posters through private media tokens and revokes them on disable', async () => {
  const { status, item } = await catalog();
  const url = await service.poster(status.context, item.id);
  const entry = tokens.resolve(tokenFromUrl(url!)!);
  expect(entry?.mime).toBe('image/png');
  expect(await fs.readFile(entry!.path)).toEqual(png);
  const before = fetcher.mock.calls.length;
  expect(await service.poster(status.context, item.id)).toBe(url);
  expect(fetcher).toHaveBeenCalledTimes(before);
  await service.configure({ enabled: false });
  expect(tokens.resolve(tokenFromUrl(url!)!)).toBeNull();
});
it('revalidates item identity and maps only a bounded NAS-relative file for playback', async () => {
  const { status, item } = await catalog();
  await service.play(status.context, item.id, true);
  expect(play).toHaveBeenCalledWith(
    nasId,
    'Movies\\fixture.mkv',
    12000,
    expect.any(Function),
    undefined,
  );
  fetcher
    .mockResolvedValueOnce(
      json({ MediaContainer: { machineIdentifier: 'fixture-server', version: '1.43.0.1' } }),
    )
    .mockResolvedValueOnce(
      json({ MediaContainer: { Metadata: [{ ...meta, guid: 'plex://movie/other' }] } }),
    );
  await expect(service.play(status.context, item.id, true)).rejects.toThrow();
  expect(play).toHaveBeenCalledTimes(1);
});
it('updates watched state only on explicit request and accepts successful empty responses', async () => {
  const { status, item } = await catalog();
  expect(fetcher.mock.calls.some(([url]) => href(url).includes('scrobble'))).toBe(false);
  await service.watched(status.context, item.id, true);
  const last = fetcher.mock.calls.at(-1);
  if (!last) throw Error('Missing Plex request');
  const url = new URL(href(last[0]));
  expect(url.pathname).toBe('/:/scrobble');
  expect(url.searchParams.get('key')).toBe('42');
  expect(url.searchParams.get('identifier')).toBe('com.plexapp.plugins.library');
});
it('rejects old or unissued capabilities, public servers and escaping path mappings', async () => {
  const { status, item } = await catalog();
  epoch++;
  await expect(service.play(status.context, item.id, true)).rejects.toThrow();
  const current = await service.status();
  expect(current.context).not.toBe(status.context);
  await expect(service.poster(current.context, randomUUID())).rejects.toThrow();
  for (const url of [
    'https://example.com',
    'http://8.8.8.8:32400',
    'http://user:secret@192.168.1.10:32400',
    'http://192.168.1.10:32400/path',
  ])
    expect(() => normalizePlexServer(url)).toThrow();
  expect(plexConfigSchema.safeParse({ ...config, token: 'bad\r\nheader' }).success).toBe(false);
  for (const file of [
    '/volume1/video2/fixture.mkv',
    '/volume1/video/../secret.mkv',
    '/volume1/video/x:stream.mkv',
    '/volume1/video/.videoslim-trash/a.mkv',
  ])
    expect(mapPlexFile(file, config.mappings)).toBeNull();
  expect(mapPlexFile('D:\\Movies\\A.mkv', [{ serverPrefix: 'd:\\movies', nasId }])).toEqual({
    nasId,
    relative: 'A.mkv',
  });
});
it('rejects late responses after a lock even if the transport ignores cancellation', async () => {
  const status = await service.configure(config);
  let release!: (value: Response) => void;
  fetcher.mockImplementation(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const pending = service.sections(status.context);
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalled());
  allowed = false;
  epoch++;
  release(json({ MediaContainer: { machineIdentifier: 'fixture-server', version: '1.43.0.1' } }));
  await expect(pending).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it('refuses image URLs outside the server, old PMS versions and failed requests without retrying', async () => {
  const status = await service.configure(config);
  fetcher.mockResolvedValueOnce(
    json({ MediaContainer: { machineIdentifier: 'fixture-server', version: '1.40.0' } }),
  );
  await expect(service.sections(status.context)).rejects.toThrow('1.41.9');
  fetcher.mockResolvedValueOnce(new Response(null, { status: 401 }));
  const before = fetcher.mock.calls.length;
  await expect(service.sections(status.context)).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(before + 1);
  await service.sections(status.context);
  fetcher.mockResolvedValueOnce(
    json({
      MediaContainer: {
        Metadata: [
          { ...meta, thumb: 'https://evil.example/image', parentThumb: '', grandparentThumb: '' },
        ],
        offset: 0,
      },
    }),
  );
  const page = await service.list({
    context: status.context,
    libraryId: '1',
    offset: 0,
    search: '',
  });
  expect(page.items[0]!.hasPoster).toBe(false);
  expect(await service.poster(status.context, page.items[0]!.id)).toBeNull();
});
