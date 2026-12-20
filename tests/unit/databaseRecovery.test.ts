import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { openDatabase, currentVersion } from '../../src/main/database/Database';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '../../src/main/database/migrations';
import { EditProjectRepository } from '../../src/main/repositories/EditProjectRepository';
import { newProject } from '../../src/main/services/edit/VideoEditService';

it('backs up committed WAL data before migration and leaves the old schema recoverable', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vslim-recovery-'));
  const file = path.join(directory, 'app.sqlite');
  const old = new DatabaseSync(file);
  old.exec('PRAGMA journal_mode=WAL');
  for (const migration of MIGRATIONS.slice(0, -1)) old.exec(migration.up);
  old.exec(`PRAGMA user_version=${LATEST_SCHEMA_VERSION - 1}`);
  old.exec("INSERT INTO settings(key,value_json) VALUES('recovery-marker','original')");
  let upgraded: DatabaseSync | undefined;
  try {
    upgraded = openDatabase(file);
    expect(currentVersion(upgraded)).toBe(LATEST_SCHEMA_VERSION);
    const backup = new DatabaseSync(
      path.join(`${file}.backups`, fs.readdirSync(`${file}.backups`)[0]!),
      { readOnly: true },
    );
    try {
      expect(currentVersion(backup)).toBe(LATEST_SCHEMA_VERSION - 1);
      expect(
        backup.prepare("SELECT value_json FROM settings WHERE key='recovery-marker'").get()
          ?.value_json,
      ).toBe('original');
      expect(backup.prepare('PRAGMA quick_check').get()?.quick_check).toBe('ok');
    } finally {
      backup.close();
    }
  } finally {
    upgraded?.close();
    old.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

it('isolates invalid JSON and invalid project shapes while preserving their exact rows', () => {
  const db = openDatabase(':memory:');
  try {
    const repository = new EditProjectRepository(db);
    const healthy = newProject('healthy', new Date().toISOString());
    repository.insert(healthy);
    const insert = db.prepare('INSERT INTO edit_projects VALUES(?,?,?,?,?)');
    insert.run('broken-json', 'broken', '{', 'now', 'now');
    insert.run('broken-shape', 'broken', '{"clips":null}', 'now', 'now');
    expect(
      repository
        .list((p) => ({ clipCount: p.clips.length, durationSec: 0 }))
        .filter((p) => !p.corrupt)
        .map((p) => p.id),
    ).toEqual([healthy.id]);
    expect(() => repository.get('broken-json')).toThrow('손상');
    expect(db.prepare('SELECT json FROM edit_projects WHERE id=?').get('broken-json')?.json).toBe(
      '{',
    );
    expect(db.prepare('SELECT COUNT(*) AS count FROM edit_projects').get()?.count).toBe(3);
  } finally {
    db.close();
  }
});

it('uses indexes for project ordering and per-root available item counts', () => {
  const db = openDatabase(':memory:');
  try {
    const projects = JSON.stringify(
      db
        .prepare(
          'EXPLAIN QUERY PLAN SELECT id,name,json FROM edit_projects ORDER BY updated_at DESC',
        )
        .all(),
    );
    expect(projects).toContain('idx_edit_projects_updated');
    expect(projects).not.toContain('TEMP B-TREE');
    const roots = JSON.stringify(
      db
        .prepare(
          'EXPLAIN QUERY PLAN SELECT COUNT(*) FROM library_items WHERE root_id=? AND missing=0',
        )
        .all('fixture'),
    );
    expect(roots).toContain('COVERING INDEX idx_library_root_missing');
  } finally {
    db.close();
  }
});
