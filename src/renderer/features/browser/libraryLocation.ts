import type { LibraryRoot } from '../../../shared/types/domain';

export interface LibraryLocation {
  rootId: string | null;
  dir: string | null;
}
function normalized(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '').toLocaleLowerCase();
}
export function resolveLibraryLocation(roots: LibraryRoot[], path: string): LibraryLocation | null {
  if (!path.trim()) return { rootId: null, dir: null };
  if (path.split(/[\\/]/).some((part) => part === '.' || part === '..')) return null;
  const value = normalized(path);
  const root = roots
    .filter(
      (root) => value === normalized(root.path) || value.startsWith(normalized(root.path) + '/'),
    )
    .sort((a, b) => b.path.length - a.path.length)[0];
  return root
    ? { rootId: root.id, dir: value === normalized(root.path) ? null : path.replace(/[\\/]+$/, '') }
    : null;
}
export function parentLibraryLocation(
  roots: LibraryRoot[],
  location: LibraryLocation,
): LibraryLocation {
  if (!location.dir) return { rootId: null, dir: null };
  const root = roots.find((root) => root.id === location.rootId);
  const parent = location.dir.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]+$/, '');
  const resolved = resolveLibraryLocation(root ? [root] : [], parent);
  return resolved ?? { rootId: location.rootId, dir: null };
}
