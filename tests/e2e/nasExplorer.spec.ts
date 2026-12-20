import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from 'vite';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import type { VideoSlimApi } from '../../src/shared/contracts/ipc';
import type { NasFileManager } from '../../src/main/services/NasFileManager';
import type { Db } from '../../src/main/database/Database';
let app: ElectronApplication, page: Page, work: string, root: string;
test.beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'vslim-nas-explorer-'));
  root = path.join(work, 'share');
  fs.mkdirSync(root);
  fs.mkdirSync(path.join(root, '원본'));
  fs.mkdirSync(path.join(root, '대상'));
  fs.writeFileSync(path.join(root, '원본/문서.txt'), 'preserved original');
  fs.writeFileSync(path.join(root, '원본/이동.txt'), 'move intact');
  fs.writeFileSync(path.join(root, '메모.txt'), 'note');
  fs.writeFileSync(path.join(root, 'file2.txt'), '2');
  fs.writeFileSync(path.join(root, 'file10.txt'), '10');
  fs.writeFileSync(path.join(root, 'drag-a.txt'), 'drag a');
  fs.writeFileSync(path.join(root, 'drag-b.txt'), 'drag b');
  fs.mkdirSync(path.join(root, '드래그 폴더'));
  fs.mkdirSync(path.join(root, '드래그 폴더/하위'));
  fs.writeFileSync(path.join(root, '드래그 폴더/내부.txt'), 'nested');
  await build({
    configFile: false,
    logLevel: 'error',
    build: {
      outDir: path.join(work, 'module'),
      emptyOutDir: true,
      target: 'node22',
      lib: {
        entry: path.resolve('tests/fixtures/nasModule.ts'),
        formats: ['cjs'],
        fileName: () => 'fixture.cjs',
      },
      rollupOptions: { external: [/^node:/] },
    },
  });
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
  await page.getByRole('button', { name: 'NAS', exact: true }).waitFor();
  const connection = await page.evaluate(() =>
    (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke('nas:save', {
      name: '테스트 NAS',
      path: '\\\\127.0.0.1\\fixture',
    }),
  );
  await app.evaluate(
    ({ ipcMain, BrowserWindow }, config) => {
      const loader = process.getBuiltinModule('module').createRequire(config.module);
      const fixture = loader(config.module) as {
        NasFileManager: typeof import('../../src/main/services/NasFileManager').NasFileManager;
        openDatabase: typeof import('../../src/main/database/Database').openDatabase;
        moveNasNoReplace: typeof import('../../src/main/platform/nasMove').moveNasNoReplace;
      };
      const db = fixture.openDatabase(':memory:');
      const files = new fixture.NasFileManager(
        db,
        async () => config.root,
        fixture.moveNasNoReplace,
        (task) => {
          for (const window of BrowserWindow.getAllWindows())
            window.webContents.send('nas:files.changed', task);
        },
      );
      (globalThis as unknown as { testNas: { files: NasFileManager; db: Db } }).testNas = {
        files,
        db,
      };
      const wrap = (channel: string, handler: (request: never) => unknown): void => {
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, async (_event, request) => {
          try {
            return { ok: true, data: await handler(request as never) };
          } catch {
            return {
              ok: false,
              error: { code: 'INVALID_STATE', detail: 'Fixture operation failed' },
            };
          }
        });
      };
      wrap(
        'nas:directory',
        ({
          id,
          relativePath,
          offset,
          foldersOnly,
        }: {
          id: string;
          relativePath: string;
          offset: number;
          foldersOnly?: boolean;
        }) => {
          const counter = globalThis as unknown as { nasDirectoryRequests?: number };
          counter.nasDirectoryRequests = (counter.nasDirectoryRequests ?? 0) + 1;
          return files.directory(id, relativePath, offset, foldersOnly);
        },
      );
      wrap('nas:files.start', (request) => files.start(request));
      wrap('nas:files.tasks', () => files.tasks());
      wrap('nas:files.cancel', ({ id }: { id: string }) => files.cancel(id));
      wrap('nas:files.trash', ({ id }: { id: string }) => files.trash(id));
    },
    { module: path.join(work, 'module/fixture.cjs'), root, id: connection.id },
  );
  await page.getByRole('button', { name: 'NAS', exact: true }).click();
  await page.getByRole('button', { name: '연결 / 새로고침', exact: true }).click();
  await expect(
    page
      .getByRole('grid', { name: 'NAS 파일 목록' })
      .getByRole('row')
      .filter({ hasText: '메모.txt' }),
  ).toBeVisible();
});
test.afterAll(async () => {
  await app.evaluate(async () => {
    const fixture = (globalThis as unknown as { testNas?: { files: NasFileManager; db: Db } })
      .testNas;
    if (!fixture) return;
    await fixture.files.shutdown();
    fixture.db.close();
  });
  await app.close();
  if (work) {
    const absolute = path.resolve(work);
    if (
      path.dirname(absolute) !== path.resolve(os.tmpdir()) ||
      !path.basename(absolute).startsWith('vslim-nas-explorer-')
    )
      throw Error('Unsafe cleanup');
    fs.rmSync(absolute, { recursive: true, force: true });
  }
});
const row = (name: string) =>
  page.getByRole('grid', { name: 'NAS 파일 목록' }).getByRole('row').filter({ hasText: name });
async function folder(name: string): Promise<void> {
  await row(name).getByRole('button', { name: '폴더 열기', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'NAS 주소', exact: true })).toHaveValue(name);
}
async function taskDone(name: string): Promise<void> {
  await expect(
    page
      .locator('.nas-task')
      .filter({ hasText: new RegExp(`^${name} · 완료`) })
      .first(),
  ).toHaveCount(1, { timeout: 20000 });
}
test('shows all files and metadata, natural sorting, history, folder tree and multi-selection', async () => {
  const names = await page.locator('.nas-file-name>span').allTextContents();
  expect(names.indexOf('file2.txt')).toBeLessThan(names.indexOf('file10.txt'));
  await page.getByRole('checkbox', { name: 'file2.txt 선택', exact: true }).check();
  await page.getByRole('checkbox', { name: 'file10.txt 선택', exact: true }).check();
  await expect(page.getByRole('status')).toContainText('2개 선택');
  await folder('원본');
  await expect(row('문서.txt')).toBeVisible();
  await page.getByRole('button', { name: '뒤로', exact: true }).click();
  await expect(row('메모.txt')).toBeVisible();
  await page.getByRole('button', { name: '앞으로', exact: true }).click();
  await expect(row('문서.txt')).toBeVisible();
  await page.getByRole('button', { name: '상위 폴더', exact: true }).click();
  await expect(page.getByRole('tree', { name: 'NAS 폴더 트리' })).toBeVisible();
  await page.getByRole('button', { name: '썸네일 보기', exact: true }).click();
  await expect(
    page
      .getByRole('listbox', { name: 'NAS 파일 목록' })
      .getByRole('option')
      .filter({ hasText: '메모.txt' }),
  ).toBeVisible();
  await page.getByRole('button', { name: '목록 보기', exact: true }).click();
});
test('retains NAS selection, folder, filter, view and selection on workspace return without directory requests', async () => {
  await expect(
    page
      .getByRole('tree', { name: 'NAS 폴더 트리' })
      .getByRole('button', { name: '원본', exact: true }),
  ).toBeVisible();
  await folder('원본');
  await expect(row('문서.txt')).toBeVisible();
  await page.getByRole('checkbox', { name: '문서.txt 선택', exact: true }).check();
  await page.getByRole('searchbox', { name: '현재 목록 검색' }).fill('문서');
  await page.getByRole('combobox', { name: 'NAS 정렬' }).selectOption('modified');
  await page.getByRole('button', { name: '썸네일 보기', exact: true }).click();
  const reads = await app.evaluate(
    () => (globalThis as unknown as { nasDirectoryRequests: number }).nasDirectoryRequests,
  );
  const selectedNas = await page.getByRole('combobox', { name: '등록된 NAS' }).inputValue();
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page.getByRole('button', { name: 'NAS', exact: true }).click();
  await expect(page.getByRole('combobox', { name: '등록된 NAS' })).toHaveValue(selectedNas);
  await expect(page.getByRole('textbox', { name: 'NAS 주소', exact: true })).toHaveValue('원본');
  await expect(page.getByRole('searchbox', { name: '현재 목록 검색' })).toHaveValue('문서');
  await expect(page.getByRole('combobox', { name: 'NAS 정렬' })).toHaveValue('modified');
  await expect(
    page
      .getByRole('listbox', { name: 'NAS 파일 목록' })
      .getByRole('option')
      .filter({ hasText: '문서.txt' }),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(
    page
      .getByRole('tree', { name: 'NAS 폴더 트리' })
      .getByRole('button', { name: '원본', exact: true }),
  ).toBeVisible();
  expect(
    await app.evaluate(
      () => (globalThis as unknown as { nasDirectoryRequests: number }).nasDirectoryRequests,
    ),
  ).toBe(reads);
  await page.getByRole('button', { name: '목록 보기', exact: true }).click();
  await page.getByRole('searchbox', { name: '현재 목록 검색' }).fill('');
  await page.getByRole('combobox', { name: 'NAS 정렬' }).selectOption('name');
  await page.getByRole('button', { name: '상위 폴더', exact: true }).click();
  await expect(row('메모.txt')).toBeVisible();
});

test('reloads a changed NAS list after file work completes in another workspace', async () => {
  const id = await page.getByRole('combobox', { name: '등록된 NAS' }).inputValue();
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page.evaluate(
    (id) =>
      (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke('nas:files.start', {
        type: 'mkdir',
        id,
        parent: '',
        name: '복귀 새 폴더',
      }),
    id,
  );
  await expect.poll(() => fs.existsSync(path.join(root, '복귀 새 폴더'))).toBe(true);
  await expect
    .poll(() =>
      app.evaluate(() =>
        (globalThis as unknown as { testNas: { files: NasFileManager } }).testNas.files
          .tasks()
          .some((task) => task.type === 'mkdir' && task.status === 'done'),
      ),
    )
    .toBe(true);
  await page.getByRole('button', { name: 'NAS', exact: true }).click();
  await expect(row('복귀 새 폴더')).toBeVisible();
});

test('creates and renames files through dialogs and confirms recoverable deletion/restoration', async () => {
  await page.getByRole('button', { name: '새 폴더', exact: true }).click();
  let dialog = page.getByRole('dialog', { name: '새 폴더', exact: true });
  await dialog.getByRole('textbox', { name: '이름', exact: true }).fill('생성 폴더');
  await dialog.getByRole('button', { name: '저장', exact: true }).click();
  await taskDone('새 폴더');
  await expect(row('생성 폴더')).toBeVisible();
  await row('메모.txt').click();
  await page.getByRole('button', { name: '이름 변경', exact: true }).click();
  dialog = page.getByRole('dialog', { name: '이름 변경', exact: true });
  await dialog.getByRole('textbox', { name: '이름', exact: true }).fill('변경.txt');
  await dialog.getByRole('button', { name: '저장', exact: true }).click();
  await taskDone('이름 변경');
  await expect(row('변경.txt')).toBeVisible();
  await row('변경.txt').click();
  await page.getByRole('button', { name: '삭제', exact: true }).click();
  dialog = page.getByRole('dialog', { name: '선택한 항목 삭제', exact: true });
  expect(fs.existsSync(path.join(root, '변경.txt'))).toBe(true);
  await dialog.getByRole('button', { name: '복구함으로 이동', exact: true }).click();
  await taskDone('복구함 이동');
  await expect(row('변경.txt')).toHaveCount(0);
  await page.getByRole('button', { name: '복구함', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'NAS 복구함', exact: true });
  await dialog.getByRole('checkbox').first().check();
  await dialog.getByRole('button', { name: '선택 복원', exact: true }).click();
  await taskDone('복원');
  await expect(row('변경.txt')).toBeVisible();
  expect(fs.readFileSync(path.join(root, '변경.txt'), 'utf8')).toBe('note');
});
test('copies through the internal clipboard across folders, preserving original content', async () => {
  await folder('원본');
  await row('문서.txt').click();
  await page.getByRole('button', { name: '복사', exact: true }).click();
  await page.getByRole('button', { name: '상위 폴더', exact: true }).click();
  await expect(row('대상')).toBeVisible();
  await folder('대상');
  await page.getByRole('button', { name: '붙여넣기', exact: true }).click();
  await taskDone('복사');
  await expect(row('문서.txt')).toBeVisible();
  expect(fs.readFileSync(path.join(root, '원본/문서.txt'), 'utf8')).toBe('preserved original');
  expect(fs.readFileSync(path.join(root, '대상/문서.txt'), 'utf8')).toBe('preserved original');
  if (process.env.VIDEOSLIM_CAPTURE_UI) {
    await page.getByRole('button', { name: '상위 폴더', exact: true }).click();
    await expect(row('대상')).toBeVisible();
    await page.screenshot({ path: path.resolve('scratchpad/nas-explorer.png') });
  }
});

test('cuts and pastes with keyboard shortcuts and clears the completed move clipboard', async () => {
  await page.getByRole('textbox', { name: 'NAS 주소', exact: true }).fill('');
  await page.getByRole('textbox', { name: 'NAS 주소', exact: true }).press('Enter');
  await expect(row('원본')).toBeVisible();
  await folder('원본');
  await row('이동.txt').click();
  await page.keyboard.press('Control+x');
  await page.getByRole('button', { name: '상위 폴더', exact: true }).click();
  await expect(row('대상')).toBeVisible();
  await folder('대상');
  // A removed folder button can leave focus on body before the next animation frame.
  await page.getByRole('textbox', { name: 'NAS 주소', exact: true }).focus();
  await page.getByRole('textbox', { name: 'NAS 주소', exact: true }).blur();
  await page.keyboard.press('Control+v');
  await taskDone('이동');
  await expect(row('이동.txt')).toBeVisible();
  expect(fs.existsSync(path.join(root, '원본/이동.txt'))).toBe(false);
  expect(fs.readFileSync(path.join(root, '대상/이동.txt'), 'utf8')).toBe('move intact');
  await expect(page.getByRole('button', { name: '붙여넣기', exact: true })).toBeDisabled();
  await row('이동.txt').click();
  await page.keyboard.press('F2');
  await expect(page.getByRole('dialog', { name: '이름 변경', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('drags multiple files onto a folder and moves them back through the tree', async () => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1440, 1100));
  await page.getByRole('textbox', { name: 'NAS 주소', exact: true }).fill('');
  await page.getByRole('textbox', { name: 'NAS 주소', exact: true }).press('Enter');
  await expect(row('drag-a.txt')).toBeVisible();
  await page.getByRole('checkbox', { name: 'drag-a.txt 선택', exact: true }).check();
  await page.getByRole('checkbox', { name: 'drag-b.txt 선택', exact: true }).check();
  await expect(page.getByRole('status')).toContainText('2개 선택');
  await row('drag-a.txt').locator('.nas-file-name').dragTo(row('대상').locator('.nas-file-name'));
  await expect.poll(() => fs.existsSync(path.join(root, '대상/drag-b.txt'))).toBe(true);
  expect(fs.existsSync(path.join(root, 'drag-a.txt'))).toBe(false);
  expect(fs.readFileSync(path.join(root, '대상/drag-a.txt'), 'utf8')).toBe('drag a');
  await folder('대상');
  await expect(row('drag-b.txt')).toBeVisible();
  const treeRoot = page
    .getByRole('tree', { name: 'NAS 폴더 트리' })
    .getByRole('button', { name: '테스트 NAS', exact: true });
  await row('drag-a.txt').dragTo(treeRoot);
  await expect.poll(() => fs.existsSync(path.join(root, 'drag-a.txt'))).toBe(true);
  expect(fs.existsSync(path.join(root, '대상/drag-a.txt'))).toBe(false);
  expect(fs.readFileSync(path.join(root, 'drag-a.txt'), 'utf8')).toBe('drag a');
  await row('drag-b.txt').dragTo(
    page
      .getByRole('navigation', { name: '현재 NAS 경로' })
      .getByRole('button', { name: '테스트 NAS', exact: true }),
  );
  await expect.poll(() => fs.existsSync(path.join(root, 'drag-b.txt'))).toBe(true);
});

test('rejects dropping a folder on itself or its descendant, then supports icon-view dragging', async () => {
  await page.getByRole('textbox', { name: 'NAS 주소', exact: true }).fill('');
  await page.getByRole('textbox', { name: 'NAS 주소', exact: true }).press('Enter');
  await expect(row('드래그 폴더')).toBeVisible();
  await page
    .getByRole('tree')
    .getByRole('button', { name: '드래그 폴더 펼치기', exact: true })
    .click();
  await row('드래그 폴더').dragTo(row('드래그 폴더'));
  await expect(
    page.getByRole('tree').getByRole('button', { name: '하위', exact: true }),
  ).toBeVisible();
  await row('드래그 폴더')
    .locator('.nas-file-name')
    .dragTo(page.getByRole('tree').getByRole('button', { name: '하위', exact: true }));
  expect(fs.readFileSync(path.join(root, '드래그 폴더/내부.txt'), 'utf8')).toBe('nested');
  await page.getByRole('button', { name: '썸네일 보기', exact: true }).click();
  const tiles = page.getByRole('listbox', { name: 'NAS 파일 목록' });
  await tiles
    .getByRole('option')
    .filter({ hasText: 'drag-a.txt' })
    .dragTo(tiles.getByRole('option').filter({ hasText: '대상' }));
  await expect.poll(() => fs.existsSync(path.join(root, '대상/drag-a.txt'))).toBe(true);
  expect(fs.existsSync(path.join(root, 'drag-a.txt'))).toBe(false);
  await page.keyboard.down('Control');
  try {
    await tiles
      .getByRole('option')
      .filter({ hasText: 'drag-b.txt' })
      .dragTo(tiles.getByRole('option').filter({ hasText: '대상' }));
  } finally {
    await page.keyboard.up('Control');
  }
  await expect.poll(() => fs.existsSync(path.join(root, '대상/drag-b.txt'))).toBe(true);
  expect(fs.readFileSync(path.join(root, 'drag-b.txt'), 'utf8')).toBe('drag b');
  await tiles
    .getByRole('option')
    .filter({ hasText: '드래그 폴더' })
    .dragTo(tiles.getByRole('option').filter({ hasText: '대상' }));
  await expect.poll(() => fs.existsSync(path.join(root, '대상/드래그 폴더/내부.txt'))).toBe(true);
  expect(fs.existsSync(path.join(root, '드래그 폴더'))).toBe(false);
  expect(fs.readFileSync(path.join(root, '대상/드래그 폴더/내부.txt'), 'utf8')).toBe('nested');
});
