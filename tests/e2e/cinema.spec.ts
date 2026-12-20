import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  _electron as electron,
  test,
  expect,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { generateAll } from '../fixtures/generate';
import type { VideoSlimApi } from '../../src/shared/contracts/ipc';
let app: ElectronApplication, page: Page, work: string, folder: string, before: string;
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'vslim-cinema-e2e-'));
  folder = path.join(work, 'Movies');
  fs.mkdirSync(folder);
  const fixture = generateAll();
  fs.copyFileSync(fixture['h264_sdr.mp4'], path.join(folder, 'Arrival.2016.1080p.mp4'));
  fs.copyFileSync(fixture['no_audio.mp4'], path.join(folder, 'Holiday.2024.mp4'));
  before = createHash('sha256')
    .update(fs.readFileSync(path.join(folder, 'Arrival.2016.1080p.mp4')))
    .digest('hex');
  fs.writeFileSync(
    path.join(folder, 'Arrival.2016.1080p.nfo'),
    '<movie><title>도착</title><originaltitle>Arrival</originaltitle><year>2016</year><plot>테스트용 영화 정보입니다. 원본 파일은 그대로 보관합니다.</plot><genre>SF</genre><director>테스트 감독</director><actor><name>테스트 배우</name></actor></movie>',
  );
  execFileSync(process.env.FFMPEG_PATH ?? 'ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    fixture['h264_sdr.mp4'],
    '-frames:v',
    '1',
    '-vf',
    'scale=400:600',
    path.join(folder, 'Arrival.2016.1080p-poster.png'),
  ]);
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
});
test.afterAll(async () => {
  await app.close();
  const resolved = path.resolve(work);
  if (
    path.dirname(resolved) !== path.resolve(os.tmpdir()) ||
    !path.basename(resolved).startsWith('vslim-cinema-e2e-')
  )
    throw Error('Unsafe cleanup');
  fs.rmSync(resolved, { recursive: true, force: true });
});
test('indexes registered folders into the cinema catalog and keeps the file-management view', async () => {
  await page.getByRole('button', { name: '라이브러리', exact: true }).click();
  await expect(page.getByRole('heading', { name: '나의 영상 컬렉션' })).toBeVisible();
  await page.evaluate(
    (dir) =>
      (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke(
        'library:roots.addPath',
        { path: dir, includeSubfolders: true },
      ),
    folder,
  );
  await expect(page.getByRole('list', { name: '작품 목록' }).getByRole('listitem')).toHaveCount(2, {
    timeout: 60000,
  });
  await page.getByRole('button', { name: '파일 관리', exact: true }).click();
  await expect(page.getByRole('listbox', { name: '미디어 항목' }).getByRole('option')).toHaveCount(
    3,
  );
  await page.getByRole('button', { name: '영상 컬렉션', exact: true }).click();
});
test('imports NFO and a cached local poster, and persists watchlist and watched filters', async () => {
  await page.getByRole('listitem', { name: 'Arrival 작품 정보', exact: true }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: '옆의 NFO·포스터 가져오기', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: '도착', exact: true })).toBeVisible();
  await expect(dialog.getByText('테스트 감독', { exact: true })).toBeVisible();
  const image = dialog.getByRole('img', { name: '도착 포스터' });
  await expect(image).toHaveAttribute('src', /^vslim-media:\/\/file\//);
  await expect
    .poll(() =>
      image.evaluate((node) => (node as unknown as { naturalWidth: number }).naturalWidth),
    )
    .toBeGreaterThan(0);
  await dialog.getByRole('button', { name: '나의 목록에 추가', exact: true }).click();
  await expect(
    dialog.getByRole('button', { name: '나의 목록에서 제외', exact: true }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: '닫기', exact: true }).click();
  await page.getByRole('button', { name: '나의 목록', exact: true }).click();
  await expect(page.getByRole('list', { name: '작품 목록' }).getByRole('listitem')).toHaveCount(1);
  await page.getByRole('listitem', { name: '도착 작품 정보', exact: true }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: '감상 완료로 표시', exact: true }).click();
  await expect(dialog.getByRole('button', { name: '미시청으로 표시', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '닫기', exact: true }).click();
  await page.getByRole('button', { name: '감상 완료', exact: true }).click();
  await expect(page.getByRole('listitem', { name: '도착 작품 정보', exact: true })).toBeVisible();
});
test('edits movie metadata, filters by saved genres and preserves data across reload', async () => {
  await page.getByRole('listitem', { name: '도착 작품 정보', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: '영화 정보 편집', exact: true }).click();
  await dialog.getByRole('textbox', { name: '작품 제목', exact: true }).fill('나의 도착');
  const genres = dialog.getByRole('textbox', { name: '장르 (쉼표 구분)', exact: true });
  await genres.fill('');
  await genres.pressSequentially('SF, Drama');
  await dialog.getByRole('button', { name: '영화 정보 저장', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: '나의 도착', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '닫기', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: '라이브러리', exact: true }).click();
  await page.getByRole('combobox', { name: '영화 장르', exact: true }).selectOption('Drama');
  await expect(
    page.getByRole('listitem', { name: '나의 도착 작품 정보', exact: true }),
  ).toBeVisible();
  expect(
    createHash('sha256')
      .update(fs.readFileSync(path.join(folder, 'Arrival.2016.1080p.mp4')))
      .digest('hex'),
  ).toBe(before);
  if (process.env.VIDEOSLIM_CAPTURE_UI) {
    await page.screenshot({ path: path.resolve('scratchpad/cinema-library.png') });
    await page
      .locator('.cinema-grid')
      .screenshot({ path: path.resolve('scratchpad/cinema-cards.png') });
  }
});
async function managementTools(): Promise<void> {
  const tools = page.locator('.cinema-tools');
  if ((await tools.getAttribute('open')) === null) await tools.locator('summary').click();
}

test('keeps online metadata disabled by default and saves/deletes only an encrypted token', async () => {
  await managementTools();
  await page.getByRole('button', { name: '영화 정보 설정', exact: true }).click();
  let dialog = page.getByRole('dialog');
  const toggle = dialog.getByRole('checkbox', { name: 'TMDB 영화 정보 조회 허용', exact: true });
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await dialog
    .getByLabel('TMDB API Read Access Token', { exact: true })
    .fill('test-placeholder-token');
  await dialog.getByRole('button', { name: '설정 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const state = await page.evaluate(() =>
    (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke(
      'cinema:provider.status',
    ),
  );
  expect(state).toEqual({ enabled: true, configured: true });
  await page.getByRole('button', { name: '영화 정보 설정', exact: true }).click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('TMDB API Read Access Token', { exact: true })).toHaveValue('');
  const savedToggle = dialog.getByRole('checkbox', {
    name: 'TMDB 영화 정보 조회 허용',
    exact: true,
  });
  await expect(savedToggle).toBeEnabled();
  await expect(savedToggle).toBeChecked();
  await savedToggle.uncheck();
  await dialog.getByRole('button', { name: '설정 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke(
        'cinema:provider.status',
      ),
    ),
  ).toEqual({ enabled: false, configured: false });
});

test('imports local metadata for the current catalog page with visible progress', async () => {
  await managementTools();
  await page.getByRole('combobox', { name: '영화 장르', exact: true }).selectOption('');
  await page.getByRole('button', { name: '전체 작품', exact: true }).click();
  await expect(page.getByRole('list', { name: '작품 목록' }).getByRole('listitem')).toHaveCount(2);
  await page.getByRole('button', { name: '목록의 로컬 정보 읽기', exact: true }).click();
  await expect(
    page.getByText('로컬 정보 2/2 · 가져옴 1 · 건너뜀 1', { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('listitem', { name: '도착 작품 정보', exact: true })).toBeVisible();
  expect(
    createHash('sha256')
      .update(fs.readFileSync(path.join(folder, 'Arrival.2016.1080p.mp4')))
      .digest('hex'),
  ).toBe(before);
  if (process.env.VIDEOSLIM_CAPTURE_UI)
    await page.screenshot({ path: path.resolve('scratchpad/cinema-library.png') });
});

test('adds, refreshes and unregisters a PC folder directly from the collection while preserving files', async () => {
  const easyFolder = path.join(work, 'Easy');
  fs.mkdirSync(easyFolder);
  const media = path.join(easyFolder, 'Simple.2025.mp4');
  fs.copyFileSync(generateAll()['h264_sdr.mp4'], media);
  const originalHash = createHash('sha256').update(fs.readFileSync(media)).digest('hex');
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, easyFolder);
  await page.getByRole('button', { name: '영상 추가', exact: true }).click();
  let manager = page.getByRole('dialog', { name: '영상 폴더 관리', exact: true });
  await expect(
    manager.getByRole('checkbox', { name: 'PC 하위 폴더 포함', exact: true }),
  ).toBeChecked();
  await expect(manager.getByRole('button', { name: 'PC 폴더 추가', exact: true })).toBeEnabled();
  await manager.getByRole('button', { name: 'PC 폴더 추가', exact: true }).click();
  await expect(
    manager.getByRole('status').filter({ hasText: 'PC 폴더를 추가했습니다' }),
  ).toBeVisible();
  await expect(
    manager.getByRole('region', { name: '등록된 영상 폴더' }).getByRole('listitem'),
  ).toHaveCount(2);
  await manager.getByRole('button', { name: '닫기', exact: true }).click();
  await expect(page.getByRole('list', { name: '작품 목록' }).getByRole('listitem')).toHaveCount(1, {
    timeout: 30000,
  });
  await expect(page.getByRole('listitem', { name: 'Simple 작품 정보', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '폴더 관리', exact: true }).click();
  manager = page.getByRole('dialog', { name: '영상 폴더 관리', exact: true });
  const source = manager.getByRole('listitem').filter({ hasText: easyFolder });
  await source.getByRole('button', { name: '새 영상 확인', exact: true }).click();
  await expect(
    manager.getByRole('status').filter({ hasText: '새 영상을 확인하고 있습니다' }),
  ).toBeVisible();
  await expect(source.getByRole('button', { name: '등록 해제', exact: true })).toBeEnabled();
  await source.getByRole('button', { name: '등록 해제', exact: true }).click();
  const confirm = manager.getByRole('group', { name: '폴더 등록 해제 확인' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: '취소', exact: true }).click();
  await expect(source).toHaveCount(1);
  await source.getByRole('button', { name: '등록 해제', exact: true }).click();
  await confirm.getByRole('button', { name: '등록 해제 확인', exact: true }).click();
  await expect(
    manager.getByRole('status').filter({ hasText: '등록을 해제했습니다' }),
  ).toBeVisible();
  await expect(source).toHaveCount(0);
  expect(createHash('sha256').update(fs.readFileSync(media)).digest('hex')).toBe(originalHash);
  await manager.getByRole('button', { name: '닫기', exact: true }).click();
  await expect(page.getByRole('list', { name: '작품 목록' }).getByRole('listitem')).toHaveCount(2);
});
