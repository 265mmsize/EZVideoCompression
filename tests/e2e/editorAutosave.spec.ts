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
test.beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'videoslim-editor-save-'));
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
  // Hold the debounce well beyond the test so only the explicit leave flush can persist changes.
  await page.evaluate(`(() => {
    const original = window.setTimeout.bind(window);
    window.setTimeout = (callback, delay, ...args) => original(callback, delay === 600 ? 60000 : delay, ...args);
  })()`);
});
test.afterAll(async () => {
  await app?.close();
  if (work) fs.rmSync(work, { recursive: true, force: true });
});

test('flushes a name edit on immediate menu navigation and restores it from the project database', async () => {
  await page
    .getByRole('navigation', { name: '주 메뉴' })
    .getByRole('button', { name: '영상 편집', exact: true })
    .click();
  await page.getByRole('button', { name: '새 프로젝트', exact: true }).click();
  const name = page.getByRole('textbox', { name: '프로젝트 이름', exact: true });
  await name.fill('메뉴 이동 직전 마지막 변경');
  await page
    .getByRole('navigation', { name: '주 메뉴' })
    .getByRole('button', { name: 'NAS', exact: true })
    .click();
  await expect(name).toHaveCount(0);
  await page
    .getByRole('navigation', { name: '주 메뉴' })
    .getByRole('button', { name: '영상 편집', exact: true })
    .click();
  const saved = page
    .getByRole('list', { name: '프로젝트 목록' })
    .getByRole('button')
    .filter({ hasText: '메뉴 이동 직전 마지막 변경' });
  await expect(saved).toHaveCount(1);
  await saved.click();
  await expect(name).toHaveValue('메뉴 이동 직전 마지막 변경');
});

test('keeps the editor and its current draft when saving fails during menu navigation', async () => {
  if (!app) throw new Error('Electron is not running');
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('edit:project.save');
    ipcMain.handle('edit:project.save', () => ({
      ok: false,
      error: { code: 'INVALID_STATE', detail: '저장 실패 회귀 검증' },
    }));
  });
  const name = page.getByRole('textbox', { name: '프로젝트 이름', exact: true });
  await name.fill('저장 실패 시 보존할 변경');
  await page
    .getByRole('navigation', { name: '주 메뉴' })
    .getByRole('button', { name: 'NAS', exact: true })
    .click();
  await expect(name).toHaveValue('저장 실패 시 보존할 변경');
  await expect(page.getByText(/프로젝트 저장 실패:/)).toBeVisible();
});
