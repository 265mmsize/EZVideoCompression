import { afterEach, expect, it, vi } from 'vitest';
import {
  DEFAULT_WORKSPACE,
  WORKSPACE_GROUPS,
  WORKSPACE_LIST,
  isWorkspaceId,
  parseWorkspacePreferences,
  readWorkspacePreferences,
  saveWorkspacePreferences,
} from '../../src/renderer/app/workspaces';

afterEach(() => vi.unstubAllGlobals());
it('restores valid navigation preferences and rejects removed, prototype and corrupted IDs', () => {
  expect(parseWorkspacePreferences('{"active":"nas","collapsed":true}')).toEqual({
    active: 'nas',
    collapsed: true,
  });
  for (const raw of [
    null,
    '{',
    'null',
    '[]',
    '{"active":"constructor"}',
    '{"active":"__proto__"}',
    '{"active":"removed-module"}',
  ])
    expect(parseWorkspacePreferences(raw)).toEqual(DEFAULT_WORKSPACE);
  expect(isWorkspaceId('toString')).toBe(false);
});
it('gives each registered workspace a unique stable identity and a valid navigation group', () => {
  expect(new Set(WORKSPACE_LIST.map((item) => item.id)).size).toBe(WORKSPACE_LIST.length);
  for (const workspace of WORKSPACE_LIST) {
    expect(WORKSPACE_GROUPS.some((group) => group.id === workspace.group)).toBe(true);
    expect(workspace.label.length).toBeGreaterThan(0);
  }
});
it('keeps navigation usable when local preference storage is unavailable', () => {
  vi.stubGlobal('localStorage', {
    getItem: () => {
      throw new Error('unavailable');
    },
    setItem: () => {
      throw new Error('full');
    },
  });
  expect(readWorkspacePreferences()).toEqual(DEFAULT_WORKSPACE);
  expect(() => saveWorkspacePreferences({ active: 'library', collapsed: true })).not.toThrow();
});
