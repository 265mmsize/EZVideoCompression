import { expect, it } from 'vitest';
import {
  chooseNasSelection,
  pushNasHistory,
  sortNasEntries,
} from '../../src/renderer/features/nas/explorerModel';
import type { NasFileEntry } from '../../src/shared/nas';
it('keeps folders first, uses numeric names and applies date/size sorting', () => {
  const entries: NasFileEntry[] = [
    { name: 'file10', relativePath: 'file10', kind: 'file', sizeBytes: 10, modifiedMs: 10 },
    { name: 'file2', relativePath: 'file2', kind: 'file', sizeBytes: 2, modifiedMs: 20 },
    { name: 'z', relativePath: 'z', kind: 'folder', sizeBytes: null, modifiedMs: 3 },
  ];
  expect(sortNasEntries(entries, 'name', false).map((v) => v.name)).toEqual([
    'z',
    'file2',
    'file10',
  ]);
  expect(sortNasEntries(entries, 'size', true).map((v) => v.name)).toEqual([
    'z',
    'file10',
    'file2',
  ]);
  expect(entries[0]!.name).toBe('file10');
});
it('truncates forward history only on a new successful navigation and preserves selection identities', () => {
  expect(pushNasHistory({ paths: ['', 'A', 'B'], index: 1 }, 'C')).toEqual({
    paths: ['', 'A', 'C'],
    index: 2,
  });
  expect(chooseNasSelection(['a'], 'b', ['a', 'b', 'c'], 'a', true, false)).toEqual(['a', 'b']);
  expect(chooseNasSelection(['a'], 'c', ['a', 'b', 'c'], 'a', false, true)).toEqual([
    'a',
    'b',
    'c',
  ]);
  expect(chooseNasSelection(['a', 'b'], 'b', ['a', 'b', 'c'], 'a', true, false)).toEqual(['a']);
});
