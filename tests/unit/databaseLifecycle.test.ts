import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { openDatabase } from '../../src/main/database/Database';

it('closes a database handle when startup rejects a newer schema without changing its version', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vslim-db-lifecycle-'));
  const file = path.join(directory, 'future.sqlite');
  const fixture = new DatabaseSync(file);
  fixture.exec('PRAGMA user_version = 2147483000');
  fixture.close();
  const original = Object.getOwnPropertyDescriptor(DatabaseSync.prototype, 'exec')?.value as (
    this: DatabaseSync,
    sql: string,
  ) => void;
  const opened = new Set<DatabaseSync>();
  vi.spyOn(DatabaseSync.prototype, 'exec').mockImplementation(function (
    this: DatabaseSync,
    sql: string,
  ) {
    opened.add(this);
    return original.call(this, sql);
  });
  const close = vi.spyOn(DatabaseSync.prototype, 'close');
  try {
    expect(() => openDatabase(file)).toThrow('보다 최신');
    expect(close).toHaveBeenCalledOnce();
  } finally {
    if (!close.mock.calls.length) for (const database of opened) database.close();
    vi.restoreAllMocks();
    const check = new DatabaseSync(file, { readOnly: true });
    try {
      expect(check.prepare('PRAGMA user_version').get()?.user_version).toBe(2147483000);
    } finally {
      check.close();
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }
});
