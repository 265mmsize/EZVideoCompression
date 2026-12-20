import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import type { VideoSlimApi } from '../../src/shared/contracts/ipc';

const root = process.env.VIDEOSLIM_LIVE_NAS_ROOT;
const relative = process.env.VIDEOSLIM_LIVE_NAS_VIDEO;
test.skip(!root || !relative, 'Explicit live NAS opt-in required');
function cleanup(work: string): void {
  const owned = path.resolve(work);
  if (
    path.dirname(owned) !== path.resolve(os.tmpdir()) ||
    !path.basename(owned).startsWith('videoslim-live-player-nas-')
  )
    throw Error('Unexpected test directory');
  fs.rmSync(owned, { recursive: true, force: true });
}

test('opens a real NAS video from the media player and receives native video and audio output', async () => {
  if (!root || !relative) throw Error('No live NAS input');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'videoslim-live-player-nas-'));
  let app: ElectronApplication | undefined;
  try {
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
    const page = await app.firstWindow();
    await page.getByRole('button', { name: '플레이어', exact: true }).click();
    await page.getByRole('button', { name: 'NAS 영상 열기', exact: true }).click();
    const picker = page.getByRole('dialog', { name: 'NAS에서 영상 열기' });
    await picker
      .getByRole('textbox', { name: '플레이어 NAS 연결 이름' })
      .fill('Live NAS verification');
    await picker.getByRole('textbox', { name: '플레이어 NAS 공유 경로' }).fill(root);
    await picker.getByRole('button', { name: 'NAS 등록', exact: true }).click();
    await expect(picker.getByRole('combobox', { name: '플레이어 NAS 선택' })).toHaveValue(
      /[a-f0-9-]{36}/,
    );
    const segments = relative.split('\\');
    const filename = segments.pop();
    if (!filename || segments.some((v) => !v || v === '.' || v === '..'))
      throw Error('Invalid relative test path');
    for (const [index, segment] of [...segments, filename].entries()) {
      const last = index === segments.length;
      const button = picker.getByRole('button', {
        name: `${last ? '재생' : '폴더'} · ${segment}`,
        exact: true,
      });
      let found = false;
      for (let pageIndex = 0; pageIndex < 20; pageIndex++) {
        await expect(
          picker.getByRole('status').filter({ hasText: 'NAS 폴더를 여는 중' }),
        ).toHaveCount(0, { timeout: 20000 });
        await expect(picker.getByRole('alert')).toHaveCount(0);
        if (await button.count()) {
          found = true;
          break;
        }
        const next = picker.getByRole('button', { name: '다음 목록', exact: true });
        if (!(await next.isEnabled())) break;
        await next.click();
      }
      expect(found, 'Live test input not found in the NAS listing').toBe(true);
      await button.dblclick();
    }
    await expect(picker).toHaveCount(0, { timeout: 30000 });
    await expect(page.getByRole('heading', { name: filename, exact: true })).toBeVisible();
    await expect
      .poll(
        async () => {
          const status = await page.evaluate(() =>
            (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke(
              'player:status',
            ),
          );
          return (
            status.state === 'Playing' &&
            status.displayedPictures > 0 &&
            status.playedAudioBuffers > 0 &&
            status.error === null
          );
        },
        { timeout: 30000 },
      )
      .toBe(true);
    await page.evaluate(() =>
      (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke('player:close'),
    );
  } finally {
    await app?.close();
    cleanup(work);
  }
});
