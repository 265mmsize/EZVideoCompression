import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer, type Server } from 'node:http';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import type { VideoSlimApi } from '../../src/shared/contracts/ipc';

let server: Server | undefined, app: ElectronApplication | undefined;
let page: Page, work: string, address: string;
const token = 'synthetic-plex-private-token';
const requests: { path: string; token: string | undefined; offset: number; search: string }[] = [];
let failNextPage = false;
const watched = new Set<string>();
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nm9kAAAAASUVORK5CYII=',
  'base64',
);
function movie(key: string, type = 'movie', title = `Movie ${key.padStart(2, '0')}`) {
  return {
    ratingKey: key,
    type,
    title,
    guid: `plex://${type}/${key}`,
    year: 2026,
    summary: '<b>Plain Plex summary</b>',
    thumb: `/library/metadata/${key}/thumb/100`,
    duration: 60000,
    viewOffset: 12000,
    viewCount: watched.has(key) ? 1 : 0,
    Media: [{ Part: [{ file: '/volume1/video/fixture.mkv' }] }],
    Genre: [{ tag: 'Fixture' }],
  };
}
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'vslim-plex-e2e-'));
  server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const auth = request.headers['x-plex-token'];
    requests.push({
      path: url.pathname,
      token: typeof auth === 'string' ? auth : undefined,
      offset: Number(request.headers['x-plex-container-start'] ?? 0),
      search: url.searchParams.get('title') ?? '',
    });
    if (auth !== token) {
      response.writeHead(401);
      response.end();
      return;
    }
    const json = (value: unknown): void => {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ MediaContainer: value }));
    };
    if (url.pathname === '/identity') {
      json({ machineIdentifier: 'owned-fixture-server', version: '1.43.0.1' });
      return;
    }
    if (url.pathname === '/library/sections') {
      json({
        Directory: [
          {
            key: '1',
            title: 'Fixture Movies',
            type: 'movie',
            Location: [{ path: '/volume1/video' }],
          },
          { key: '2', title: 'Fixture Series', type: 'show' },
        ],
      });
      return;
    }
    if (url.pathname === '/library/sections/1/all') {
      if (url.searchParams.get('title') === 'Duplicates') {
        json({
          Metadata: [movie('900'), movie('901')],
          offset: Number(request.headers['x-plex-container-start'] ?? 0),
          totalSize: 100,
        });
        return;
      }
      const all = Array.from({ length: 72 }, (_, index) => movie(String(index + 1))).filter(
        (v) =>
          !url.searchParams.get('title') || v.title.includes(url.searchParams.get('title') ?? ''),
      );
      const offset = Number(request.headers['x-plex-container-start'] ?? 0);
      if (offset === 24 && failNextPage) {
        failNextPage = false;
        response.writeHead(503);
        response.end();
        return;
      }
      const send = (): void =>
        json({ Metadata: all.slice(offset, offset + 24), offset, totalSize: all.length });
      if (url.searchParams.get('title') === 'Slow') setTimeout(send, 700);
      else send();
      return;
    }
    if (url.pathname === '/library/sections/2/all') {
      json({ Metadata: [movie('200', 'show', 'Fixture Show')], offset: 0, totalSize: 1 });
      return;
    }
    if (url.pathname === '/library/metadata/200/children') {
      json({ Metadata: [movie('201', 'season', 'Season 1')], offset: 0, totalSize: 1 });
      return;
    }
    if (url.pathname === '/library/metadata/201/children') {
      json({ Metadata: [movie('202', 'episode', 'Episode One')], offset: 0, totalSize: 1 });
      return;
    }
    if (/^\/library\/metadata\/\d+\/thumb\/100$/.test(url.pathname)) {
      response.writeHead(200, { 'Content-Type': 'image/png' });
      response.end(png);
      return;
    }
    const detail = /^\/library\/metadata\/(\d+)$/.exec(url.pathname);
    if (detail) {
      json({
        Metadata: [
          movie(
            detail[1] ?? '1',
            detail[1] === '202' ? 'episode' : 'movie',
            detail[1] === '202' ? 'Episode One' : undefined,
          ),
        ],
      });
      return;
    }
    if (url.pathname === '/:/scrobble' || url.pathname === '/:/unscrobble') {
      const key = url.searchParams.get('key') ?? '';
      if (url.pathname === '/:/scrobble') watched.add(key);
      else watched.delete(key);
      response.writeHead(200, { 'Content-Length': '0' });
      response.end();
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const bound = server.address();
  if (!bound || typeof bound === 'string') throw Error('No fixture server');
  address = `http://127.0.0.1:${bound.port}`;
  const env = { ...process.env, NODE_ENV: 'test' };
  delete (env as NodeJS.ProcessEnv).ELECTRON_RUN_AS_NODE;
  const packaged = process.env.VIDEOSLIM_PACKAGED_EXE;
  app = await electron.launch({
    ...(packaged ? { executablePath: packaged } : {}),
    args: [
      ...(packaged ? [] : [path.resolve('out/main/index.js')]),
      `--user-data-dir=${path.join(work, 'data')}`,
    ],
    env,
    timeout: 60000,
  });
  page = await app.firstWindow();
  await page.getByRole('button', { name: '라이브러리', exact: true }).click();
  await page.getByRole('button', { name: 'Plex', exact: true }).click();
});
test.afterAll(async () => {
  if (app) await app.close();
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
  }
  if (work) {
    const resolved = path.resolve(work);
    if (
      path.dirname(resolved) !== path.resolve(os.tmpdir()) ||
      !path.basename(resolved).startsWith('vslim-plex-e2e-')
    )
      throw Error('Unsafe cleanup');
    fs.rmSync(resolved, { recursive: true, force: true });
  }
});

test('connects only after opt-in and renders real API libraries and protected poster images', async () => {
  await expect(page.getByRole('heading', { name: 'Plex 서버를 연결하세요' })).toBeVisible();
  expect(requests).toHaveLength(0);
  await page.getByRole('button', { name: '설정에서 Plex 연결 관리', exact: true }).click();
  const settings = page.getByRole('region', { name: 'Plex 연결 설정', exact: true });
  await expect(settings.getByLabel('X-Plex-Token', { exact: true })).toHaveValue('');
  expect(requests).toHaveLength(0);
  await settings.getByRole('checkbox', { name: '내부망 Plex 연결 사용', exact: true }).check();
  await settings.getByLabel('Plex 서버 주소', { exact: true }).fill(address);
  await settings.getByLabel('X-Plex-Token', { exact: true }).fill(token);
  await settings.getByRole('button', { name: 'Plex 연결 저장', exact: true }).click();
  await expect(settings.getByRole('status')).toContainText('Plex 연결 설정을 저장했습니다');
  await expect(settings.getByLabel('X-Plex-Token', { exact: true })).toHaveValue('');
  await page.getByRole('button', { name: '라이브러리', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Plex 라이브러리 선택' })).toHaveValue('1');
  await expect(
    page.getByRole('list', { name: 'Plex 작품 목록' }).getByRole('listitem'),
  ).toHaveCount(24);
  const image = page.getByRole('img', { name: 'Movie 01 포스터', exact: true });
  await expect(image).toHaveAttribute('src', /^vslim-media:\/\/file\//);
  await expect
    .poll(() =>
      image.evaluate((image) => (image as unknown as { naturalWidth: number }).naturalWidth),
    )
    .toBe(1);
  expect(requests.every((request) => request.token === token)).toBe(true);
  expect(requests.every((request) => !request.path.includes(token))).toBe(true);
  const stored = await app!.evaluate(({ app }) => {
    const { DatabaseSync } = process.getBuiltinModule<'node:sqlite'>('node:sqlite');
    const paths = process.getBuiltinModule('path');
    const db = new DatabaseSync(paths.join(app.getPath('userData'), 'videoslim.sqlite'));
    try {
      return JSON.stringify(
        db.prepare("SELECT value_json FROM settings WHERE key='plex-secret'").get(),
      );
    } finally {
      db.close();
    }
  });
  expect(stored).not.toContain(token);
});
test('appends consecutive scroll batches without losing earlier cards, then searches and changes watched state', async () => {
  await expect(page.getByRole('button', { name: '다음 페이지', exact: true })).toHaveCount(0);
  await page.getByTestId('plex-feed-sentinel').scrollIntoViewIfNeeded();
  await expect(page.getByRole('listitem', { name: 'Movie 25 Plex 작품' })).toBeVisible();
  await expect(
    page.getByRole('list', { name: 'Plex 작품 목록' }).getByRole('listitem'),
  ).toHaveCount(48);
  await expect(page.getByRole('listitem', { name: 'Movie 01 Plex 작품' })).toHaveCount(1);
  await page.getByTestId('plex-feed-sentinel').scrollIntoViewIfNeeded();
  await expect(
    page.getByRole('list', { name: 'Plex 작품 목록' }).getByRole('listitem'),
  ).toHaveCount(72);
  await expect(page.getByText('모든 작품을 불러왔습니다.', { exact: true })).toBeVisible();
  expect(
    requests.filter((v) => v.path === '/library/sections/1/all' && !v.search).map((v) => v.offset),
  ).toEqual([0, 24, 48]);
  await page.getByRole('searchbox', { name: 'Plex 작품 검색' }).fill('Movie 01');
  await expect(
    page.getByRole('list', { name: 'Plex 작품 목록' }).getByRole('listitem'),
  ).toHaveCount(1);
  await page.getByRole('listitem', { name: 'Movie 01 Plex 작품' }).click();
  const detail = page.getByRole('dialog', { name: 'Movie 01', exact: true });
  await expect(detail.getByText('<b>Plain Plex summary</b>', { exact: true })).toBeVisible();
  expect(watched.size).toBe(0);
  await detail.getByRole('button', { name: 'Plex 감상 완료 표시', exact: true }).click();
  await expect.poll(() => watched.has('1')).toBe(true);
  await expect(detail.getByRole('button', { name: '감상 완료 해제', exact: true })).toBeEnabled();
  await detail.getByRole('button', { name: '감상 완료 해제', exact: true }).click();
  await expect.poll(() => watched.has('1')).toBe(false);
  await detail.getByRole('button', { name: '닫기', exact: true }).click();
});

test('keeps existing cards on a failed continuation, retries that offset and ignores a late old search', async () => {
  await page.getByRole('searchbox', { name: 'Plex 작품 검색' }).fill('');
  await expect(
    page.getByRole('list', { name: 'Plex 작품 목록' }).getByRole('listitem'),
  ).toHaveCount(24);
  failNextPage = true;
  await page.getByTestId('plex-feed-sentinel').scrollIntoViewIfNeeded();
  await expect(
    page.getByRole('button', { name: '이어서 다시 불러오기', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('list', { name: 'Plex 작품 목록' }).getByRole('listitem'),
  ).toHaveCount(24);
  await page.getByRole('button', { name: '이어서 다시 불러오기', exact: true }).click();
  await expect(
    page.getByRole('list', { name: 'Plex 작품 목록' }).getByRole('listitem'),
  ).toHaveCount(48);
  await page.getByRole('searchbox', { name: 'Plex 작품 검색' }).fill('Slow');
  await expect.poll(() => requests.some((v) => v.search === 'Slow')).toBe(true);
  await page.getByRole('searchbox', { name: 'Plex 작품 검색' }).fill('Movie 02');
  await expect(page.getByRole('listitem', { name: 'Movie 02 Plex 작품' })).toBeVisible();
  await page.waitForTimeout(900);
  await expect(
    page.getByRole('list', { name: 'Plex 작품 목록' }).getByRole('listitem'),
  ).toHaveCount(1);
  await expect(page.getByRole('listitem', { name: 'Movie 02 Plex 작품' })).toBeVisible();
});

test('deduplicates repeated server pages and stops automatic requests when no new works arrive', async () => {
  await page.getByRole('searchbox', { name: 'Plex 작품 검색' }).fill('Duplicates');
  await expect(
    page.getByRole('list', { name: 'Plex 작품 목록' }).getByRole('listitem'),
  ).toHaveCount(2);
  await expect(
    page.getByText('새 작품이 없어 자동 불러오기를 멈췄습니다. 목록을 새로고침할 수 있습니다.', {
      exact: true,
    }),
  ).toBeVisible();
  await page.waitForTimeout(300);
  expect(requests.filter((v) => v.search === 'Duplicates').map((v) => v.offset)).toEqual([0, 2]);
});
test('navigates show-season-episode data and stores an explicit NAS path mapping without exposing its token', async () => {
  await page.getByRole('combobox', { name: 'Plex 라이브러리 선택' }).selectOption('2');
  await page.getByRole('listitem', { name: 'Fixture Show Plex 작품' }).click();
  await page.getByRole('listitem', { name: 'Season 1 Plex 작품' }).click();
  await page.getByRole('listitem', { name: 'Episode One Plex 작품' }).click();
  await expect(page.getByRole('dialog', { name: 'Episode One', exact: true })).toBeVisible();
  const nas = await page.evaluate(() =>
    (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke('nas:save', {
      name: 'Fixture NAS',
      path: '\\\\127.0.0.1\\video',
    }),
  );
  await page.getByRole('button', { name: 'NAS 재생 경로 연결', exact: true }).click();
  const settings = page.getByRole('region', { name: 'Plex 연결 설정', exact: true });
  await expect(settings.getByLabel('X-Plex-Token', { exact: true })).toHaveValue('');
  await settings
    .getByRole('textbox', { name: 'Plex 서버 폴더 1', exact: true })
    .fill('/volume1/video');
  await settings.getByRole('combobox', { name: '연결할 NAS 1', exact: true }).selectOption(nas.id);
  await settings.getByRole('button', { name: 'Plex 연결 저장', exact: true }).click();
  await expect(settings.getByRole('status')).toContainText('Plex 연결 설정을 저장했습니다');
  const status = await page.evaluate(() =>
    (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke('plex:status'),
  );
  expect(status.mappings).toEqual([{ serverPrefix: '/volume1/video', nasId: nas.id }]);
  expect(JSON.stringify(status)).not.toContain(token);
});
test('deletes the stored connection when disabled and makes no API calls on reload', async () => {
  const settings = page.getByRole('region', { name: 'Plex 연결 설정', exact: true });
  await settings.getByRole('checkbox', { name: '내부망 Plex 연결 사용', exact: true }).uncheck();
  await settings.getByRole('button', { name: 'Plex 연결 저장', exact: true }).click();
  await expect(settings.getByRole('status')).toContainText('Plex 연결을 해제');
  await page.getByRole('button', { name: '라이브러리', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Plex 서버를 연결하세요' })).toBeVisible();
  const count = requests.length;
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Plex 서버를 연결하세요' })).toBeVisible();
  expect(requests).toHaveLength(count);
});

test('virtualizes 10,000 synthetic items and keeps both ends and keyboard navigation reachable', async () => {
  await app!.evaluate(({ ipcMain }) => {
    const replies: Record<string, unknown> = {
      'plex:status': {
        enabled: true,
        configured: true,
        serverUrl: 'http://127.0.0.1',
        context: 'fixture',
        mappings: [],
      },
      'plex:sections': [{ id: 'large', title: 'Large fixture', type: 'movie', locations: [] }],
      'plex:list': {
        items: Array.from({ length: 10000 }, (_, index) => ({
          id: `large-${index}`,
          type: 'movie',
          title: `Large ${index}`,
          summary: '',
          year: 2026,
          durationMs: 10000,
          positionMs: 0,
          watched: false,
          hasPoster: false,
          parentTitle: '',
          genres: [],
        })),
        total: 10000,
        offset: 0,
        nextOffset: null,
      },
    };
    for (const [channel, data] of Object.entries(replies)) {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, () => ({ ok: true, data }));
    }
  });
  await page.reload();
  const list = page.getByRole('list', { name: 'Plex 작품 목록' });
  await expect(page.getByText('10000 / 10000개 항목', { exact: true })).toBeVisible();
  const maximum = await list.getByRole('listitem').count();
  expect(maximum).toBeLessThan(250);
  await expect(
    page.getByRole('listitem', { name: 'Large 0 Plex 작품', exact: true }),
  ).toBeVisible();
  const start = Date.now();
  await page.getByTestId('plex-feed-sentinel').scrollIntoViewIfNeeded();
  await expect(
    page.getByRole('listitem', { name: 'Large 9999 Plex 작품', exact: true }),
  ).toBeVisible();
  expect(await list.getByRole('listitem').count()).toBeLessThan(250);
  await page.evaluate("document.querySelector('.library-workspace-content').scrollTop=0");
  const first = page.getByRole('listitem', { name: 'Large 0 Plex 작품', exact: true });
  await expect(first).toBeVisible();
  await first.focus();
  await page.keyboard.press('ArrowRight');
  await expect(
    page.getByRole('listitem', { name: 'Large 1 Plex 작품', exact: true }),
  ).toBeFocused();
  const metrics = {
    items: 10000,
    initialRenderedCards: maximum,
    roundTripMs: Date.now() - start,
    finalRenderedCards: await list.getByRole('listitem').count(),
    rendererHeap: await (await page.context().newCDPSession(page)).send('Runtime.getHeapUsage'),
  };
  fs.writeFileSync(
    path.resolve('scratchpad/remaining-plex-10000.json'),
    JSON.stringify(metrics, null, 2),
  );
});
