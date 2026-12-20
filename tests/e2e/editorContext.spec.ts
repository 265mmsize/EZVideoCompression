import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { _electron as electron, expect, test } from '@playwright/test';

test('context commands use the clicked clip, constrain split and keep the menu on screen', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-context-'));
  const bin = path.resolve('resources/binaries/win32-x64'),
    file = path.join(root, 'clip.mp4');
  execFileSync(
    path.join(bin, 'ffmpeg.exe'),
    [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=160x90:r=30:d=6',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      file,
    ],
    { windowsHide: true },
  );
  const env = { ...process.env, PATH: `${bin};${process.env.PATH}`, NODE_ENV: 'test' };
  delete (env as NodeJS.ProcessEnv).ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(root, 'profile')],
    env,
    timeout: 60000,
  });
  try {
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, file);
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1280, height: 900 });
    page.setDefaultTimeout(10000);
    await page
      .getByRole('navigation', { name: '주 메뉴' })
      .getByRole('button', { name: '영상 편집', exact: true })
      .click();
    await page.getByRole('button', { name: '새 프로젝트', exact: true }).click();
    await page.getByRole('button', { name: '클립 추가', exact: true }).click();
    const items = page.getByRole('list', { name: '타임라인' }).getByRole('listitem');
    await expect(items).toHaveCount(1);
    await page.getByRole('slider', { name: '재생 헤드', exact: true }).fill('3');
    await page.getByRole('button', { name: '재생 헤드에서 분할', exact: true }).click();
    await expect(items).toHaveCount(2);
    await items.first().click();
    await page.getByRole('slider', { name: '재생 헤드', exact: true }).fill('1');
    await items.nth(1).click({ button: 'right' });
    const menu = page.getByRole('menu', { name: '클립 메뉴' });
    await expect(menu.getByRole('menuitem', { name: /^분할/ })).toBeDisabled();
    await expect(menu.getByRole('menuitem', { name: /^프레임 고정/ })).toBeDisabled();
    await page.keyboard.press('Escape');
    await items.first().click({ button: 'right' });
    await menu.getByRole('menuitem', { name: /^복사/ }).click();
    await items.first().click();
    await items.nth(1).click({ button: 'right' });
    await menu.getByRole('menuitem', { name: /^붙여넣기/ }).click();
    await expect(items).toHaveCount(3);
    await expect(items.last()).toHaveAttribute('title', /0\.00–3\.00/);
    await page.getByRole('button', { name: '실행 취소', exact: true }).click();
    await page.getByRole('slider', { name: '재생 헤드', exact: true }).fill('4');
    await items.first().click();
    await items.nth(1).click({ button: 'right' });
    await menu.getByRole('menuitem', { name: /^분할/ }).click();
    await expect(items).toHaveCount(3);
    await expect(items.nth(1)).toHaveAttribute('title', /3\.00–4\.00/);
    await page.getByRole('button', { name: '실행 취소', exact: true }).click();
    await items.first().click();
    await items.nth(1).click({ button: 'right' });
    await menu.getByRole('menuitem', { name: /^프레임 고정/ }).click();
    await expect(items).toHaveCount(4);
    await page.getByRole('button', { name: '실행 취소', exact: true }).click();
    await items.nth(1).click({ button: 'right' });
    await menu.getByRole('menuitem', { name: '이름 바꾸기' }).click();
    const dialog = page.getByRole('dialog', { name: '클립 이름 바꾸기' });
    await dialog.getByLabel('클립 이름').fill('두 번째 장면');
    await dialog.getByRole('button', { name: '적용', exact: true }).click();
    await expect(items.nth(1)).toContainText('두 번째 장면');
    await items.nth(1).click({ button: 'right' });
    await menu.getByRole('menuitem', { name: '기간 편집' }).click();
    const duration = page.getByRole('dialog', { name: '클립 기간 편집' });
    await duration.getByLabel('길이(초)').fill('1');
    await duration.getByRole('button', { name: '적용', exact: true }).focus();
    await page.keyboard.press('Space');
    await expect(duration).toHaveCount(0);
    await expect(items.nth(1)).toHaveAttribute('title', /3\.00–4\.00/);
    await page.getByRole('button', { name: '실행 취소', exact: true }).click();
    await expect(items.nth(1)).toHaveAttribute('title', /3\.00–6\.00/);
    await expect(items.nth(1)).toContainText('두 번째 장면');
    await page.getByRole('button', { name: '다시 실행', exact: true }).click();
    const handle = await items.nth(1).getByTitle('끝 조절 (끌면 잔물결로 줄어든다)').boundingBox();
    if (!handle) throw Error('missing trim handle');
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2 - 20, handle.y + handle.height / 2, {
      steps: 5,
    });
    await page.mouse.up();
    await expect(items.nth(1)).toHaveAttribute('title', /3\.00–3\.50/);
    await page.getByRole('button', { name: '실행 취소', exact: true }).click();
    await page.getByRole('slider', { name: '재생 헤드', exact: true }).fill('1');
    await expect(page.getByTestId('edit-frame')).toHaveAttribute('src', /^vslim-media:/);
    await page.evaluate("document.documentElement.dataset.theme = 'dark'");
    await items.nth(1).focus();
    await page.keyboard.press('Shift+F10');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem').first()).toBeFocused();
    await page.screenshot({ path: path.resolve('scratchpad/editor-context-dark.png') });
    await page.evaluate("document.documentElement.dataset.theme = 'light'");
    await page.screenshot({ path: path.resolve('scratchpad/editor-context-light.png') });
    await page.keyboard.press('End');
    await expect(menu.getByRole('menuitem').last()).toBeFocused();
    const box = await menu.boundingBox(),
      viewport = page.viewportSize();
    expect(
      box &&
        viewport &&
        box.x >= 0 &&
        box.y >= 0 &&
        box.x + box.width <= viewport.width &&
        box.y + box.height <= viewport.height,
    ).toBe(true);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(items.nth(1)).toBeFocused();
    await page.getByRole('button', { name: '선택 클립 메뉴 열기', exact: true }).click();
    await expect(menu).toBeVisible();
    await page.getByRole('textbox', { name: '프로젝트 이름', exact: true }).click();
    await expect(menu).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: '프로젝트 이름', exact: true })).toBeFocused();
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
