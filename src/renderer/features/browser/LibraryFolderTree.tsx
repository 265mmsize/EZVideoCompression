import type { ReactNode } from 'react';
import type { LibraryRoot, LibraryTreeNode } from '../../../shared/types/domain';
export function LibraryFolderTree({
  roots,
  trees,
  rootId,
  dir,
  onPick,
  actions,
}: {
  roots: LibraryRoot[];
  trees: Record<string, LibraryTreeNode>;
  rootId: string | null;
  dir: string | null;
  onPick: (rootId: string | null, dir: string | null) => void;
  actions?: (root: LibraryRoot) => ReactNode;
}): ReactNode {
  return (
    <div className="file-browser-tree" role="group" aria-label="보관 폴더 트리">
      <button
        type="button"
        aria-current={rootId === null ? 'page' : undefined}
        onClick={() => onPick(null, null)}
      >
        전체 ({roots.reduce((sum, root) => sum + root.itemCount, 0)})
      </button>
      {roots.map((root) => (
        <div key={root.id}>
          <button
            type="button"
            title={root.path}
            aria-current={rootId === root.id && !dir ? 'page' : undefined}
            onClick={() => onPick(root.id, null)}
          >
            {trees[root.id]?.name ?? root.path} ({root.itemCount})
          </button>
          {actions?.(root)}
          {trees[root.id] && (
            <Branches
              node={trees[root.id] as LibraryTreeNode}
              current={rootId === root.id ? dir : null}
              onPick={(path) => onPick(root.id, path)}
            />
          )}
        </div>
      ))}
    </div>
  );
}
function Branches({
  node,
  current,
  onPick,
}: {
  node: LibraryTreeNode;
  current: string | null;
  onPick: (path: string) => void;
}): ReactNode {
  return (
    <div className="pl-3">
      {node.children.map((child) => (
        <div key={child.path}>
          <button
            type="button"
            title={child.path}
            aria-current={current === child.path ? 'page' : undefined}
            onClick={() => onPick(child.path)}
          >
            {child.name} ({child.itemCount})
          </button>
          {child.children.length > 0 && (
            <details>
              <summary>하위 폴더</summary>
              <Branches node={child} current={current} onPick={onPick} />
            </details>
          )}
        </div>
      ))}
    </div>
  );
}
