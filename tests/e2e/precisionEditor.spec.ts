import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { _electron as electron, expect, test } from '@playwright/test';

test('performs frame edits, undo, range preview and invalidates an outdated result', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'precision-editor-ui-'));
  const bin = path.resolve('resources/binaries/win32-x64'),
    file = path.join(work, 'source.mp4');
  execFileSync(
    path.join(bin, 'ffmpeg.exe'),
    [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=160x90:r=30:d=6',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=6:sample_rate=48000',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      file,
    ],
    { windowsHide: true },
  );
  const digest = () => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
    original = digest();
  const packaged = process.env.VIDEOSLIM_PACKAGED_EXE;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: packaged
      ? [
          path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32'),
          process.env.SystemRoot,
        ].join(path.delimiter)
      : `${bin};${process.env.PATH}`,
    NODE_ENV: 'test',
  };
  delete env.FFMPEG_PATH;
  delete env.FFPROBE_PATH;
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    ...(packaged ? { executablePath: packaged } : {}),
    args: [
      ...(packaged ? [] : [path.resolve('out/main/index.js')]),
      '--user-data-dir=' + path.join(work, 'profile'),
    ],
    env: Object.fromEntries(
      Object.entries(env).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    ),
    timeout: 60000,
  });
  try {
    if (packaged) expect(await app.evaluate(({ app }) => app.isPackaged)).toBe(true);
    await app.evaluate(({ dialog, BrowserWindow }, input) => {
      BrowserWindow.getAllWindows()[0]?.webContents.setAudioMuted(true);
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [input] });
    }, file);
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    await page
      .getByRole('navigation', { name: '주 메뉴' })
      .getByRole('button', { name: '영상 편집', exact: true })
      .click();
    await page.getByRole('button', { name: '새 프로젝트', exact: true }).click();
    await page.getByRole('button', { name: '클립 추가', exact: true }).click();
    const items = page.getByRole('list', { name: '타임라인' }).getByRole('listitem');
    await expect(items).toHaveCount(1, { timeout: 30000 });
    await expect(page.getByTestId('edit-frame')).toHaveAttribute('src', /^vslim-media:/, {
      timeout: 30000,
    });
    await items.first().click();
    await page.getByRole('button', { name: '클립·효과 패널 열기', exact: true }).click();
    await page.locator('.editor-precision > summary').click();
    await page.getByRole('spinbutton', { name: '시작', exact: true }).fill('1');
    await page.getByRole('spinbutton', { name: '끝', exact: true }).fill('3');
    await page.getByRole('button', { name: '정밀 트림 앞으로', exact: true }).click();
    await expect(items.first()).toHaveAttribute('title', /1\.03–3\.03/);
    await page.getByRole('button', { name: '실행 취소', exact: true }).click();
    await expect(items.first()).toHaveAttribute('title', /1\.00–3\.00/);
    await page.getByRole('button', { name: '다시 실행', exact: true }).click();
    await expect(items.first()).toHaveAttribute('title', /1\.03–3\.03/);
    await items.first().click();
    await page.keyboard.press('Control+d');
    await expect(items).toHaveCount(2);
    await items.first().click();
    await page.getByLabel('정밀 트림 방식').selectOption('roll');
    await page.getByLabel('트림 프레임 수').selectOption('30');
    await page.getByRole('button', { name: '정밀 트림 앞으로', exact: true }).click();
    await expect(items.first()).toHaveAttribute('title', /1\.03–4\.03/);
    await page.getByRole('button', { name: '실행 취소', exact: true }).click();
    await expect(items.first()).toHaveAttribute('title', /1\.03–3\.03/);
    const code = page.getByRole('textbox', { name: '시퀀스 타임코드' });
    await code.fill('00:00:00:15');
    await code.press('Enter');
    await page.getByRole('button', { name: '다음 시퀀스 프레임', exact: true }).click();
    await expect(code).toHaveValue('00:00:00:16');
    await page.getByRole('button', { name: '이전 시퀀스 프레임', exact: true }).click();
    await page.getByRole('button', { name: '구간 시작을 재생 헤드 위치로' }).click();
    await code.fill('00:00:01:15');
    await code.press('Enter');
    await page.getByRole('button', { name: '구간 끝을 재생 헤드 위치로' }).click();
    await page.getByRole('button', { name: '스냅 켜짐 (N)', exact: true }).click();
    await expect(page.getByRole('button', { name: '스냅 꺼짐 (N)', exact: true })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await page.getByRole('button', { name: '선택 구간 렌더 미리보기', exact: true }).click();
    await expect(page.getByTestId('render-status')).toContainText('완료', { timeout: 30000 });
    await expect(page.getByText(/선택 구간 0.500–1.500초/)).toBeVisible();
    const previews = path.join(work, 'profile', 'previews');
    const output = fs.readdirSync(previews).find((name) => /^edit-.*\.mp4$/.test(name));
    expect(output).toBeTruthy();
    const duration = Number(
      execFileSync(
        path.join(bin, 'ffprobe.exe'),
        [
          '-v',
          'error',
          '-show_entries',
          'format=duration',
          '-of',
          'csv=p=0',
          path.join(previews, output ?? ''),
        ],
        { encoding: 'utf8', windowsHide: true },
      ).trim(),
    );
    expect(duration).toBeCloseTo(1, 1);
    await page.getByRole('textbox', { name: '프로젝트 이름' }).fill('renamed');
    await expect(page.getByText(/선택 구간 0.500–1.500초/)).toBeVisible();
    await page.getByRole('tab', { name: '클립', exact: true }).click();
    await items.first().click();
    await page.getByRole('button', { name: '정밀 트림 앞으로', exact: true }).click();
    await expect(
      page.getByRole('status').filter({ hasText: '편집 내용이 변경되었습니다' }),
    ).toBeVisible();
    await expect(page.getByText(/선택 구간 0.500–1.500초/)).toHaveCount(0);
    expect(digest()).toBe(original);
    await page
      .getByRole('navigation', { name: '주 메뉴' })
      .getByRole('button', { name: '뮤직', exact: true })
      .click();
    await page
      .getByRole('navigation', { name: '주 메뉴' })
      .getByRole('button', { name: '영상 편집', exact: true })
      .click();
    await page
      .getByRole('list', { name: '프로젝트 목록' })
      .getByRole('button')
      .filter({ hasText: 'renamed' })
      .click();
    await expect(
      page.getByRole('list', { name: '타임라인' }).getByRole('listitem').first(),
    ).toHaveAttribute('title', /1\.03–4\.03/);
  } finally {
    await app.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
});
