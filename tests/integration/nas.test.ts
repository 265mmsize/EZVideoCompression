import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { openDatabase } from '../../src/main/database/Database';
import { NasService } from '../../src/main/services/NasService';
import { scanNetworkRoot } from '../../src/main/services/library/LibraryIndexer';
import { createWorkspace } from './helpers';

it('asynchronously scans nested media and supports cancellation without changing originals', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vslim-nas-scan-'));
  try {
    await fs.mkdir(path.join(dir, '강의'));
    await fs.writeFile(path.join(dir, 'movie.mkv'), 'fixture');
    await fs.writeFile(path.join(dir, 'movie.srt'), '1\n00:00:00,000 --> 00:00:01,000\nsubtitle');
    await fs.writeFile(path.join(dir, '강의', 'lesson.mp4'), 'fixture');
    const before = await fs.readFile(path.join(dir, 'movie.mkv'));
    const root = await scanNetworkRoot(dir, false, () => false);
    expect(root.files.map((v) => path.basename(v.path))).toEqual(['movie.mkv']);
    expect((await scanNetworkRoot(dir, true, () => false)).files).toHaveLength(2);
    expect((await scanNetworkRoot(dir, true, () => true)).files).toHaveLength(0);
    let reads = 0;
    const canceled = await scanNetworkRoot(dir, true, () => ++reads > 3);
    expect(canceled.files.length).toBeLessThan(2);
    expect(await fs.readFile(path.join(dir, 'movie.mkv'))).toEqual(before);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

it('keeps existing library items when a previously indexed share becomes unreadable', async () => {
  const ws = createWorkspace('vslim-nas-offline-');
  const folder = path.join(ws.root, 'share');
  const offline = path.join(ws.root, 'share-offline');
  try {
    await ws.services.refreshTools();
    await fs.mkdir(folder);
    await fs.copyFile(ws.fixtures['h264_sdr.mp4'], path.join(folder, 'movie.mp4'));
    const root = ws.services.library.addRoot(folder, false);
    await ws.services.indexer.idle();
    const items = ws.services.library.query({
      rootId: root.id,
      dir: null,
      kinds: [],
      search: '',
      minRating: 0,
      label: null,
      tags: [],
      compressed: 'any',
      includeMissing: true,
      sort: 'name',
      order: 'asc',
      limit: 10,
      offset: 0,
    }).items;
    expect(items).toHaveLength(1);
    await fs.rename(folder, offline);
    ws.services.library.reindex(root.id);
    await ws.services.indexer.idle();
    expect(ws.services.library.get(items[0]!.id).missing).toBe(false);
    expect(ws.services.indexer.getState().lastError).toContain('일부 폴더를 읽지 못했거나');
  } finally {
    await ws.cleanup();
  }
});

const file = process.env['VIDEOSLIM_NAS_TEST_FILE'];
it.skipIf(!file || process.platform !== 'win32')(
  'reads the explicitly supplied SMB media folder without modifying the media',
  async () => {
    const source = file!;
    const before = await fs.stat(source);
    const db = openDatabase(':memory:');
    try {
      const nas = new NasService(db);
      const connection = nas.save('SMB test', path.dirname(source));
      const page = await nas.browse(connection.id, '', 0);
      expect(page.entries.some((v) => v.kind === 'video')).toBe(true);
      const resolved = await nas.video(connection.id, path.basename(source));
      expect((await fs.stat(resolved)).size).toBe(before.size);
      const after = await fs.stat(source);
      expect(after.mtimeMs).toBe(before.mtimeMs);
      expect(after.size).toBe(before.size);
    } finally {
      db.close();
    }
  },
);
