import { expect, it } from 'vitest';
import {
  NasWorkspaceSession,
  type NasExplorerSnapshot,
} from '../../src/renderer/features/nas/nasWorkspaceSession';
import type { NasConnection } from '../../src/shared/nas';

const nas = (id = 'one', path = '\\\\192.168.1.10\\video'): NasConnection => ({
  id,
  path,
  name: id,
});
function snapshot(): NasExplorerSnapshot {
  return {
    tree: new Map([['', { expanded: true, items: [], offset: null, loaded: true }]]),
    relative: 'Movies',
    address: 'Movies',
    entries: [],
    offset: null,
    connected: true,
    history: { paths: ['', 'Movies'], index: 1 },
    search: 'film',
    sort: 'name',
    descending: false,
    view: 'tiles',
    page: 2,
    selected: ['Movies\\film.mkv'],
    treeVisible: true,
  };
}
it('restores the selected NAS and explorer state only within the same private App session', () => {
  const session = new NasWorkspaceSession();
  session.selectedId = 'one';
  const saved = snapshot();
  session.write(nas(), saved, false);
  session.reconcile([nas()]);
  expect(session.selectedId).toBe('one');
  expect(session.read(nas())?.snapshot).toEqual(saved);
  expect(session.read(nas())?.stale).toBe(false);
  expect(new NasWorkspaceSession().read(nas())).toBeUndefined();
});
it('invalidates lists and tree data after file work and refuses changed or removed shares', () => {
  const session = new NasWorkspaceSession();
  session.write(nas(), snapshot(), false);
  session.invalidate(['other']);
  expect(session.read(nas())?.stale).toBe(false);
  session.invalidate(['one']);
  expect(session.read(nas())?.stale).toBe(true);
  expect(session.read(nas())?.snapshot.tree.size).toBe(0);
  expect(session.read(nas('one', '\\\\192.168.1.11\\private'))).toBeUndefined();
  session.selectedId = 'one';
  session.reconcile([]);
  expect(session.selectedId).toBe('');
  expect(session.read(nas())).toBeUndefined();
});
it('bounds retained explorer views and preserves pending refresh information', () => {
  const session = new NasWorkspaceSession();
  for (const id of ['one', 'two', 'three', 'four'])
    session.write(nas(id), snapshot(), id === 'four');
  expect(session.read(nas('one'))).toBeUndefined();
  expect(session.read(nas('two'))).toBeDefined();
  expect(session.read(nas('four'))?.stale).toBe(true);
});
