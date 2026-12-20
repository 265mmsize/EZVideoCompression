import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { openDatabase, type Db } from '../../src/main/database/Database';
import { NasFileManager } from '../../src/main/services/NasFileManager';
import { moveNasNoReplace, type NasMoveBatch } from '../../src/main/platform/nasMove';
import { AppError } from '../../src/main/services/AppError';
import type { NasFileOperation, NasFileTask } from '../../src/shared/nas';
import { invokeSchemas } from '../../src/shared/schemas/ipc.schemas';
let work: string, root: string, db: Db, files: NasFileManager;
const first = randomUUID(),
  second = randomUUID();
const safeMove: NasMoveBatch = async (moves) => {
  for (const move of moves) {
    if (
      await fs.lstat(move.destination).then(
        () => true,
        () => false,
      )
    )
      throw new AppError('INVALID_STATE', '동일 이름');
    await fs.rename(move.source, move.destination);
  }
};
beforeEach(async () => {
  work = await fs.mkdtemp(path.join(os.tmpdir(), 'vslim-nas-files-'));
  root = path.join(work, 'share');
  await fs.mkdir(root);
  await fs.mkdir(path.join(work, 'other'));
  db = openDatabase(':memory:');
  files = new NasFileManager(
    db,
    async (id) => {
      if (id === first) return root;
      if (id === second) return path.join(work, 'other');
      throw new AppError('INVALID_REQUEST');
    },
    safeMove,
    () => {},
  );
});
afterEach(async () => {
  await files.shutdown();
  db.close();
  const resolved = path.resolve(work);
  if (
    !path.basename(resolved).startsWith('vslim-nas-files-') ||
    path.dirname(resolved) !== path.resolve(os.tmpdir())
  )
    throw new Error('Unsafe fixture cleanup');
  await fs.rm(resolved, { recursive: true, force: true });
});
async function finish(request: NasFileOperation): Promise<NasFileTask> {
  const task = files.start(request);
  await vi.waitFor(
    () =>
      expect(files.tasks().find((v) => v.id === task.id)?.status).toMatch(
        /^(done|failed|cancelled)$/,
      ),
    { timeout: 10000 },
  );
  return files.tasks().find((v) => v.id === task.id)!;
}
it('lists all regular file kinds and metadata, pages and filters folders without following links', async () => {
  await fs.writeFile(path.join(root, 'notes.txt'), 'hello');
  await fs.writeFile(path.join(root, 'movie.mkv'), 'video');
  await fs.mkdir(path.join(root, 'folder'));
  await fs.mkdir(path.join(root, '.videoslim-trash'));
  const result = await files.directory(first, '', 0);
  expect(result.entries.map((v) => v.name).sort()).toEqual(['folder', 'movie.mkv', 'notes.txt']);
  expect(result.entries.find((v) => v.name === 'notes.txt')).toMatchObject({
    kind: 'file',
    sizeBytes: 5,
  });
  expect(result.entries.find((v) => v.name === 'folder')?.modifiedMs).toBeTypeOf('number');
  expect((await files.directory(first, '', 0, true)).entries.map((v) => v.name)).toEqual([
    'folder',
  ]);
  await expect(files.directory(first, '..', 0)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
});
it('creates, renames and refuses to overwrite an existing file', async () => {
  expect((await finish({ type: 'mkdir', id: first, parent: '', name: '새 폴더' })).status).toBe(
    'done',
  );
  await fs.writeFile(path.join(root, 'a.txt'), 'original');
  await fs.writeFile(path.join(root, 'b.txt'), 'keep');
  expect((await finish({ type: 'rename', id: first, path: 'a.txt', name: 'b.txt' })).status).toBe(
    'failed',
  );
  expect(await fs.readFile(path.join(root, 'a.txt'), 'utf8')).toBe('original');
  expect(await fs.readFile(path.join(root, 'b.txt'), 'utf8')).toBe('keep');
  expect(
    (await finish({ type: 'rename', id: first, path: 'a.txt', name: '한글.txt' })).status,
  ).toBe('done');
});
it('copies complete folder trees through staging, preserves sources and rejects self-descendants', async () => {
  await fs.mkdir(path.join(root, 'source'));
  await fs.mkdir(path.join(root, 'source/sub'));
  await fs.writeFile(path.join(root, 'source/sub/value.txt'), 'data');
  await fs.mkdir(path.join(root, 'dest'));
  const result = await finish({
    type: 'copy',
    id: first,
    paths: ['source'],
    destinationId: first,
    parent: 'dest',
  });
  expect(result.status).toBe('done');
  expect(result.bytes).toBe(4);
  expect(await fs.readFile(path.join(root, 'dest/source/sub/value.txt'), 'utf8')).toBe('data');
  expect(await fs.readFile(path.join(root, 'source/sub/value.txt'), 'utf8')).toBe('data');
  expect(
    (await fs.readdir(path.join(root, 'dest'))).some((name) =>
      name.startsWith('.videoslim-transfer'),
    ),
  ).toBe(false);
  expect(
    (
      await finish({
        type: 'copy',
        id: first,
        paths: ['source'],
        destinationId: first,
        parent: 'source/sub',
      })
    ).status,
  ).toBe('failed');
});
it.each(['EACCES', 'ENETUNREACH'])(
  'preserves originals and removes staging after injected %s during copy',
  async (code) => {
    await fs.writeFile(path.join(root, 'source.txt'), 'unchanged-original');
    await fs.mkdir(path.join(root, 'dest'));
    const fault = vi
      .spyOn(fs, 'open')
      .mockRejectedValueOnce(Object.assign(new Error('synthetic filesystem failure'), { code }));
    try {
      const result = await finish({
        type: 'copy',
        id: first,
        paths: ['source.txt'],
        destinationId: first,
        parent: 'dest',
      });
      expect(result.status).toBe('failed');
      expect(fault).toHaveBeenCalled();
      expect(await fs.readFile(path.join(root, 'source.txt'), 'utf8')).toBe('unchanged-original');
      expect(await fs.readdir(path.join(root, 'dest'))).toEqual([]);
    } finally {
      fault.mockRestore();
    }
  },
);
it('moves to the app recovery folder, survives a service restart and restores without overwriting', async () => {
  await fs.writeFile(path.join(root, 'keep.txt'), 'recover');
  expect((await finish({ type: 'trash', id: first, paths: ['keep.txt'] })).status).toBe('done');
  expect(
    await fs.lstat(path.join(root, 'keep.txt')).then(
      () => true,
      () => false,
    ),
  ).toBe(false);
  const records = await files.trash(first);
  expect(records).toHaveLength(1);
  await files.shutdown();
  files = new NasFileManager(
    db,
    async () => root,
    safeMove,
    () => {},
  );
  expect(await files.trash(first)).toEqual(records);
  await fs.writeFile(path.join(root, 'keep.txt'), 'new');
  expect((await finish({ type: 'restore', id: first, trashIds: [records[0]!.id] })).status).toBe(
    'failed',
  );
  expect(await fs.readFile(path.join(root, 'keep.txt'), 'utf8')).toBe('new');
  await fs.unlink(path.join(root, 'keep.txt'));
  expect((await finish({ type: 'restore', id: first, trashIds: [records[0]!.id] })).status).toBe(
    'done',
  );
  expect(await fs.readFile(path.join(root, 'keep.txt'), 'utf8')).toBe('recover');
  expect(await files.trash(first)).toEqual([]);
});
it('rejects symlink/junction escapes and app-private paths for both reading and writing', async () => {
  const outside = path.join(work, 'outside');
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'private.txt'), 'secret');
  await fs.symlink(outside, path.join(root, 'escape'), 'junction');
  await expect(files.directory(first, 'escape', 0)).rejects.toMatchObject({
    code: 'INVALID_REQUEST',
  });
  expect((await finish({ type: 'mkdir', id: first, parent: 'escape', name: 'bad' })).status).toBe(
    'failed',
  );
  expect(
    (await finish({ type: 'copy', id: first, paths: ['escape'], destinationId: first, parent: '' }))
      .status,
  ).toBe('failed');
  expect((await finish({ type: 'trash', id: first, paths: ['.videoslim-trash'] })).status).toBe(
    'failed',
  );
  expect(await fs.readdir(outside)).toEqual(['private.txt']);
});
it('retains sources on cancellation and removes only its own unfinished copy staging', async () => {
  await fs.writeFile(path.join(root, 'large.bin'), Buffer.alloc(4 * 1024 * 1024, 33));
  await fs.mkdir(path.join(root, 'dest'));
  let cancelled = false;
  const cancelOnProgress = (task: NasFileTask): void => {
    if (task.bytes > 0 && !cancelled) {
      cancelled = true;
      files.cancel(task.id);
    }
  };
  await files.shutdown();
  files = new NasFileManager(db, async () => root, safeMove, cancelOnProgress);
  const result = await finish({
    type: 'copy',
    id: first,
    paths: ['large.bin'],
    destinationId: first,
    parent: 'dest',
  });
  expect(result.status).toBe('cancelled');
  expect((await fs.stat(path.join(root, 'large.bin'))).size).toBe(4 * 1024 * 1024);
  expect(await fs.readdir(path.join(root, 'dest'))).toEqual([]);
});
it('supports main-selected local uploads and downloads and copy to another registered root', async () => {
  const local = path.join(work, 'local.txt');
  await fs.writeFile(local, 'local');
  const task = files.upload(first, '', [local]);
  await vi.waitFor(() => expect(files.tasks().find((v) => v.id === task.id)?.status).toBe('done'));
  expect(await fs.readFile(path.join(root, 'local.txt'), 'utf8')).toBe('local');
  const copy = await finish({
    type: 'copy',
    id: first,
    paths: ['local.txt'],
    destinationId: second,
    parent: '',
  });
  expect(copy.status).toBe('done');
  const dest = path.join(work, 'downloads');
  await fs.mkdir(dest);
  const download = files.download(first, ['local.txt'], dest);
  await vi.waitFor(() =>
    expect(files.tasks().find((v) => v.id === download.id)?.status).toBe('done'),
  );
  expect(await fs.readFile(path.join(dest, 'local.txt'), 'utf8')).toBe('local');
});
it('rejects absolute paths, root mutations, special device names and forged local upload targets at IPC', () => {
  for (const op of [
    { type: 'trash', id: first, paths: [''] },
    { type: 'rename', id: first, path: '..\\data', name: 'x' },
    { type: 'mkdir', id: first, parent: '', name: 'CON' },
    { type: 'copy', id: first, paths: ['a'], destinationId: first, parent: 'C:\\Windows' },
  ])
    expect(invokeSchemas['nas:files.start'].safeParse(op).success).toBe(false);
  expect(
    invokeSchemas['nas:files.upload'].safeParse({ id: first, parent: '', path: 'C:\\private' })
      .success,
  ).toBe(false);
});
it.skipIf(process.platform !== 'win32')(
  'uses the real Windows atomic no-replace move for files and folders',
  async () => {
    const a = path.join(root, 'a.txt'),
      b = path.join(root, 'b.txt');
    await fs.writeFile(a, 'a');
    await fs.writeFile(b, 'b');
    await expect(moveNasNoReplace([{ source: a, destination: b }])).rejects.toMatchObject({
      code: 'INVALID_STATE',
    });
    expect(await fs.readFile(a, 'utf8')).toBe('a');
    expect(await fs.readFile(b, 'utf8')).toBe('b');
    await fs.mkdir(path.join(root, 'old'));
    await fs.writeFile(path.join(root, 'old/nested.txt'), 'nested');
    await moveNasNoReplace([
      { source: path.join(root, 'old'), destination: path.join(root, 'new') },
    ]);
    expect(await fs.readFile(path.join(root, 'new/nested.txt'), 'utf8')).toBe('nested');
  },
);
