import { expect, it } from 'vitest';
import { nasDragOperation } from '../../src/renderer/features/nas/nasDragModel';

it('moves multi-selection by default and supports explicit copy without mutating selection', () => {
  const selection = { id: 'nas', paths: ['source\\a.txt', 'source\\b.txt'] };
  expect(nasDragOperation(selection, 'nas', 'target', false)).toEqual({
    type: 'move',
    id: 'nas',
    paths: selection.paths,
    destinationId: 'nas',
    parent: 'target',
  });
  expect(nasDragOperation(selection, 'nas', '', true)?.type).toBe('copy');
  expect(selection.paths).toEqual(['source\\a.txt', 'source\\b.txt']);
});
it('refuses same-parent, self, descendant, root and invalid-path drags', () => {
  for (const parent of ['', 'folder', 'folder\\child'])
    expect(nasDragOperation({ id: 'nas', paths: ['folder'] }, 'nas', parent, false)).toBeNull();
  for (const paths of [
    [],
    [''],
    ['..\\secret'],
    ['.videoslim-trash\\file'],
    Array<string>(201).fill('a'),
  ])
    expect(nasDragOperation({ id: 'nas', paths }, 'nas', 'target', false)).toBeNull();
  expect(nasDragOperation({ id: 'nas', paths: ['a'] }, 'nas', '..', false)).toBeNull();
});
