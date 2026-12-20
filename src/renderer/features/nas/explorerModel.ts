import { useSyncExternalStore } from 'react';
import type { NasFileEntry, NasFileTask } from '../../../shared/nas';
import { formatBytes } from '../../format';
import { RendererError } from '../../api';
import { ERROR_CATALOG } from '../../../shared/types/errors';
export function nasErrorText(error: unknown): string {
  return error instanceof RendererError
    ? (error.detail ?? ERROR_CATALOG[error.code].title)
    : error instanceof Error
      ? error.message
      : String(error);
}
export function formatNasSize(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : formatBytes(bytes);
}
export type NasSort = 'name' | 'size' | 'modified' | 'type';
export interface NasHistory {
  paths: string[];
  index: number;
}
export function pushNasHistory(history: NasHistory, path: string): NasHistory {
  if (history.paths[history.index] === path) return history;
  const paths = [...history.paths.slice(0, history.index + 1), path].slice(-100);
  return { paths, index: paths.length - 1 };
}
export function sortNasEntries(
  entries: NasFileEntry[],
  sort: NasSort,
  descending: boolean,
): NasFileEntry[] {
  const collator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });
  return [...entries].sort((a, b) => {
    if ((a.kind === 'folder') !== (b.kind === 'folder')) return a.kind === 'folder' ? -1 : 1;
    let value =
      sort === 'size'
        ? (a.sizeBytes ?? -1) - (b.sizeBytes ?? -1)
        : sort === 'modified'
          ? (a.modifiedMs ?? -1) - (b.modifiedMs ?? -1)
          : sort === 'type'
            ? collator.compare(fileType(a), fileType(b))
            : collator.compare(a.name, b.name);
    if (!value) value = collator.compare(a.name, b.name);
    return descending ? -value : value;
  });
}
export function fileType(entry: NasFileEntry): string {
  return entry.kind === 'folder'
    ? '폴더'
    : entry.name.includes('.')
      ? (entry.name.split('.').pop() ?? '').toUpperCase() + ' 파일'
      : '파일';
}
export function chooseNasSelection(
  selected: string[],
  path: string,
  visible: string[],
  anchor: string | null,
  ctrl: boolean,
  shift: boolean,
): string[] {
  if (shift && anchor && visible.includes(anchor)) {
    const a = visible.indexOf(anchor),
      b = visible.indexOf(path);
    if (b >= 0)
      return [
        ...new Set([
          ...(ctrl ? selected : []),
          ...visible.slice(Math.min(a, b), Math.max(a, b) + 1),
        ]),
      ].slice(0, 200);
  }
  if (ctrl)
    return selected.includes(path)
      ? selected.filter((p) => p !== path)
      : [...selected, path].slice(0, 200);
  return [path];
}
export interface NasClipboard {
  id: string;
  paths: string[];
  mode: 'copy' | 'move';
}
let clipboard: NasClipboard | null = null;
const listeners = new Set<() => void>();
const pendingMoves = new Map<string, NasClipboard>();
export function setNasClipboard(value: NasClipboard | null): void {
  clipboard = value;
  for (const listener of listeners) listener();
}
export function clearNasClipboard(expected: NasClipboard): void {
  if (clipboard === expected) setNasClipboard(null);
}
export function trackNasMove(taskId: string, value: NasClipboard): void {
  pendingMoves.set(taskId, value);
}
export function reconcileNasMoves(tasks: NasFileTask[]): void {
  for (const task of tasks) {
    const value = pendingMoves.get(task.id);
    if (!value || !['done', 'failed', 'cancelled'].includes(task.status)) continue;
    if (task.status === 'done') clearNasClipboard(value);
    pendingMoves.delete(task.id);
  }
}
export function useNasClipboard(): NasClipboard | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => clipboard,
  );
}
