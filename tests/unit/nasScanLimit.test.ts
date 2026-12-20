import type { Dir } from 'node:fs';
import fs from 'node:fs/promises';
import { expect, it, vi } from 'vitest';
import {
  MAX_ITEMS_PER_ROOT,
  scanNetworkRoot,
} from '../../src/main/services/library/LibraryIndexer';

it('bounds queued NAS directories and closes the enumeration handle at the limit', async () => {
  let opened = 0;
  let closed = 0;
  const mock = vi.spyOn(fs, 'opendir').mockImplementation(async () => {
    if (++opened > 1) throw new Error('must stop before opening any queued child');
    const entries = async function* () {
      try {
        for (let i = 0; i <= MAX_ITEMS_PER_ROOT; i++) {
          yield { name: `folder-${i}`, isSymbolicLink: () => false, isDirectory: () => true };
        }
      } finally {
        closed++;
      }
    };
    return entries() as unknown as Dir;
  });
  try {
    const result = await scanNetworkRoot('C:\\fixture', true, () => false);
    expect(result.truncated).toBe(true);
    expect(result.files).toEqual([]);
    expect(result.unreadableDirs).toEqual([]);
    expect(opened).toBe(1);
    expect(closed).toBe(1);
  } finally {
    mock.mockRestore();
  }
});
