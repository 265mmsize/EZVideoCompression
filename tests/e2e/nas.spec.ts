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
import type { PlayerStatus } from '../../src/shared/types/domain';
import type { VideoSlimApi } from '../../src/shared/contracts/ipc';

let app: ElectronApplication | undefined;
let page: Page;
let work: string;
test.beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'videoslim-nas-e2e-'));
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
  await page.getByRole('button', { name: 'NAS', exact: true }).click();
});
test.afterAll(async () => {
  if (app) await app.close();
  if (work) fs.rmSync(work, { recursive: true, force: true });
});

test('registers and restores a NAS connection, blocks public addresses and removes only its registration', async () => {
  await page.getByRole('textbox', { name: '연결 이름' }).fill('접속 차단 검증');
  await page.getByRole('textbox', { name: '공유 폴더 경로' }).fill('\\\\8.8.8.8\\video');
  await page.getByRole('button', { name: 'NAS 등록', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'NAS 연결 관리' })
    .getByRole('button', { name: '닫기', exact: true })
    .click();
  await expect(page.getByRole('combobox', { name: '등록된 NAS' })).toHaveValue(/[0-9a-f-]{36}/);
  await page.getByRole('button', { name: '라이브러리', exact: true }).click();
  await page.getByRole('button', { name: 'NAS', exact: true }).click();
  await expect(page.getByRole('combobox', { name: '등록된 NAS' })).toHaveValue(/[0-9a-f-]{36}/);
  await page.getByRole('button', { name: '연결 / 새로고침', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: '내부망 주소만 지원' })).toBeVisible();
  await page.getByRole('button', { name: 'NAS 관리', exact: true }).click();
  await page.getByRole('button', { name: '등록 해제', exact: true }).click();
  await expect(page.getByRole('combobox', { name: '등록된 NAS' })).toHaveValue('');
});

test('stores NAS credentials with Windows encryption, restores only the account name, and deletes them', async () => {
  test.skip(process.platform !== 'win32', 'Windows DPAPI storage');
  await page.getByRole('textbox', { name: '연결 이름', exact: true }).fill('암호화 저장 검증');
  await page
    .getByRole('textbox', { name: '공유 폴더 경로', exact: true })
    .fill('\\\\192.168.1.10\\video');
  await page.getByRole('button', { name: 'NAS 등록', exact: true }).click();
  await page.getByRole('textbox', { name: 'NAS 아이디', exact: true }).fill('test-nas-viewer');
  await page.getByLabel('NAS 비밀번호', { exact: true }).fill('Test-secret-저장-2026!');
  await page.getByRole('button', { name: '로그인 정보 저장', exact: true }).click();
  await expect(
    page.getByText('로그인 정보 저장됨 · 비밀번호는 표시하지 않습니다.', { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel('NAS 비밀번호', { exact: true })).toHaveValue('');
  const status = await page.evaluate(async () => {
    const api = (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim;
    const item = (await api.invoke('nas:list'))[0]!;
    return api.invoke('nas:credentials.status', { id: item.id });
  });
  expect(status).toEqual({ saved: true, username: 'test-nas-viewer' });
  const data = path.join(work, 'data');
  for (const name of fs.readdirSync(data).filter((name) => name.startsWith('videoslim.sqlite'))) {
    const bytes = fs.readFileSync(path.join(data, name));
    expect(bytes.includes(Buffer.from('Test-secret-저장-2026!'))).toBe(false);
    expect(bytes.includes(Buffer.from('test-nas-viewer'))).toBe(false);
  }
  await page.reload();
  await page.getByRole('button', { name: 'NAS', exact: true }).click();
  await page.getByRole('button', { name: 'NAS 관리', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'NAS 아이디', exact: true })).toHaveValue(
    'test-nas-viewer',
  );
  await expect(page.getByLabel('NAS 비밀번호', { exact: true })).toHaveValue('');
  await page.getByRole('button', { name: '저장한 로그인 삭제', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'NAS 아이디', exact: true })).toHaveValue('');
  await expect(page.getByRole('button', { name: '저장한 로그인 삭제', exact: true })).toHaveCount(
    0,
  );
  await page.getByRole('button', { name: '등록 해제', exact: true }).click();
});

const source = process.env['VIDEOSLIM_NAS_TEST_FILE'];
test('browses an explicitly supplied SMB folder and plays its media through the integrated player', async () => {
  test.skip(
    !source || process.platform !== 'win32',
    'Requires an explicitly supplied accessible SMB file',
  );
  const before = fs.statSync(source!);
  await page.getByRole('textbox', { name: '연결 이름' }).fill('내부망 재생 검증');
  await page.getByRole('textbox', { name: '공유 폴더 경로' }).fill(path.dirname(source!));
  await page.getByRole('button', { name: 'NAS 등록', exact: true }).click();
  await expect(page.getByRole('button', { name: '연결 / 새로고침', exact: true })).toBeEnabled();
  await page
    .getByRole('dialog', { name: 'NAS 연결 관리' })
    .getByRole('button', { name: '닫기', exact: true })
    .click();
  await page.getByRole('button', { name: '연결 / 새로고침', exact: true }).click();
  const row = page
    .getByRole('grid', { name: 'NAS 파일 목록' })
    .getByRole('row')
    .filter({ hasText: path.basename(source!) });
  await expect.poll(() => row.count()).toBe(1);
  await row.getByRole('button', { name: '재생', exact: true }).click();
  await expect
    .poll(
      async () => {
        const status = await page.evaluate(async (): Promise<PlayerStatus> => {
          const bridge = (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim;
          return bridge.invoke('player:status');
        });
        return (
          status.state === 'Playing' &&
          status.displayedPictures > 0 &&
          status.playedAudioBuffers > 0
        );
      },
      { timeout: 45000 },
    )
    .toBe(true);
  await page.getByRole('button', { name: '재생 창 닫기', exact: true }).click();
  const after = fs.statSync(source!);
  expect(after.size).toBe(before.size);
  expect(after.mtimeMs).toBe(before.mtimeMs);
});
