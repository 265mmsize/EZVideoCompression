import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';

let app: ElectronApplication | undefined;
let page: Page;
let work = '';
const screenshots = path.resolve('scratchpad/design-review');
test.beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'videoslim-design-'));
  fs.mkdirSync(screenshots, { recursive: true });
  const packaged = process.env['VIDEOSLIM_PACKAGED_EXE'];
  const env = { ...process.env, NODE_ENV: 'test' };
  delete (env as NodeJS.ProcessEnv)['ELECTRON_RUN_AS_NODE'];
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
  await app?.close();
  if (work) fs.rmSync(work, { recursive: true, force: true });
});

test('loads every registered workspace and captures the restrained light and dark layouts', async () => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.getByRole('heading', { name: '영상 압축', exact: true })).toBeVisible();
  await page.screenshot({ path: path.join(screenshots, 'compression-light.png') });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: path.join(screenshots, 'compression-dark.png') });
  const nav = page.getByRole('navigation', { name: '주 메뉴' });
  for (const label of [
    '라이브러리',
    'NAS',
    '플레이어',
    '킹뷰',
    '온라인 OTT',
    '뮤직',
    '영상 편집',
    '이미지 편집',
    '비교',
    '이력',
    '설정',
    '작업 목록',
  ]) {
    await nav.getByRole('button', { name: label, exact: true }).click();
    await expect(nav.getByRole('button', { name: label, exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.locator('.workspace-loading')).toHaveCount(0);
    await expect(page.locator('.workspace-error')).toHaveCount(0);
    if (label === 'NAS' || label === '라이브러리' || label === '플레이어') {
      await page.screenshot({
        path: path.join(
          screenshots,
          `${label === 'NAS' ? 'nas' : label === '라이브러리' ? 'library' : 'player'}-dark.png`,
        ),
      });
    }
    // A new NAS profile opens its registration dialog. Dismiss it before testing another route.
    if (label === 'NAS' && (await page.getByRole('dialog').count()) > 0) {
      await page.getByRole('dialog').getByRole('button', { name: '닫기', exact: true }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
  }
});

test('keeps compact navigation interactive, keyboard accessible and restored after reload', async () => {
  await page.setViewportSize({ width: 960, height: 700 });
  await expect(page.getByRole('button', { name: '탐색 메뉴 펼치기' })).toBeVisible();
  await page.getByRole('button', { name: '탐색 메뉴 펼치기' }).click();
  await expect(page.getByRole('button', { name: '탐색 메뉴 접기' })).toBeVisible();
  await expect(page.locator('.app-sidebar')).toHaveCSS('width', '184px');
  await page.getByRole('button', { name: '탐색 메뉴 접기' }).click();
  const nav = page.getByRole('navigation', { name: '주 메뉴' });
  const player = nav.getByRole('button', { name: '플레이어', exact: true });
  await player.focus();
  await page.keyboard.press('Enter');
  await expect(player).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.app-sidebar')).toHaveCSS('width', '64px');
  await page.screenshot({ path: path.join(screenshots, 'compact-dark.png') });
  await page.reload();
  await expect(page.getByRole('button', { name: '탐색 메뉴 펼치기' })).toBeVisible();
  await expect(nav.getByRole('button', { name: '플레이어', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  const bounds = await page.locator('.app-body').boundingBox();
  expect(bounds && bounds.x + bounds.width <= 961).toBeTruthy();
});
