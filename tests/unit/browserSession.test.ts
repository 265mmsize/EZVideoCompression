import { expect, it } from 'vitest';
import { BrowserSession } from '../../src/renderer/features/browser/browserSession';
import {
  resolveLibraryLocation,
  parentLibraryLocation,
} from '../../src/renderer/features/browser/libraryLocation';
import type { LibraryRoot } from '../../src/shared/types/domain';

it('isolates library, NAS and player browsing state and private App lifetimes', () => {
  const session = new BrowserSession();
  session.write('library:query', 'library search');
  session.write('player:library:search', 'player search');
  session.write('player:nas:search', 'NAS search');
  expect(session.read('library:query', '')).toBe('library search');
  expect(session.read('player:library:search', '')).toBe('player search');
  expect(session.read('player:nas:search', '')).toBe('NAS search');
  expect(new BrowserSession().read('library:query', '')).toBe('');
});

it('keeps typed paths and parent navigation within registered roots', () => {
  const roots = [
    { id: 'root', path: 'C:\\Video' },
    { id: 'nested', path: 'C:\\Video\\Movies' },
  ] as LibraryRoot[];
  expect(resolveLibraryLocation(roots, 'c:/video/')).toEqual({ rootId: 'root', dir: null });
  expect(resolveLibraryLocation(roots, 'C:\\Video\\Movies\\Drama')).toEqual({
    rootId: 'nested',
    dir: 'C:\\Video\\Movies\\Drama',
  });
  expect(resolveLibraryLocation(roots, 'C:\\Video2')).toBeNull();
  expect(resolveLibraryLocation(roots, 'C:\\Video\\..\\Secret')).toBeNull();
  expect(
    parentLibraryLocation(roots, { rootId: 'nested', dir: 'C:\\Video\\Movies\\Drama' }),
  ).toEqual({ rootId: 'nested', dir: null });
  expect(parentLibraryLocation(roots, { rootId: 'nested', dir: null })).toEqual({
    rootId: null,
    dir: null,
  });
});

it('bounds remembered state and retains recently updated entries', () => {
  const session = new BrowserSession();
  for (let index = 0; index < 64; index++) session.write(String(index), index);
  session.write('0', 100);
  session.write('new', 101);
  expect(session.read('0', -1)).toBe(100);
  expect(session.read('1', -1)).toBe(-1);
  expect(session.read('new', -1)).toBe(101);
});
