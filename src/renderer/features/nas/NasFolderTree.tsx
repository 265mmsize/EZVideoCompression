import { useState, useCallback, useEffect, useRef, type ReactNode } from 'react';
import { call } from '../../api';
import { Icon } from '../../design-system/Icon';
import { nasErrorText as errorText } from './explorerModel';
import type { NasFileEntry } from '../../../shared/nas';
import type { NasDropProps } from './useNasDragAndDrop';
import type { NasFolderSnapshot } from './nasWorkspaceSession';
export function NasFolderTree({
  id,
  name,
  current,
  onSelect,
  disabled = false,
  dropTarget,
  cache,
}: {
  id: string;
  name: string;
  current: string;
  onSelect: (path: string) => void;
  disabled?: boolean;
  dropTarget?: (path: string) => NasDropProps;
  cache?: Map<string, NasFolderSnapshot>;
}): ReactNode {
  return (
    <div role="tree" aria-label="NAS 폴더 트리">
      <Folder
        key={id}
        id={id}
        name={name}
        path=""
        current={current}
        onSelect={onSelect}
        depth={0}
        disabled={disabled}
        dropTarget={dropTarget}
        cache={cache}
      />
    </div>
  );
}
function Folder({
  id,
  name,
  path,
  current,
  onSelect,
  depth,
  disabled,
  dropTarget,
  cache,
}: {
  id: string;
  name: string;
  path: string;
  current: string;
  onSelect: (path: string) => void;
  depth: number;
  disabled: boolean;
  dropTarget?: (path: string) => NasDropProps;
  cache?: Map<string, NasFolderSnapshot>;
}): ReactNode {
  const saved = cache?.get(path);
  const [expanded, setExpanded] = useState(saved?.expanded ?? false),
    [items, setItems] = useState<NasFileEntry[]>(saved?.items ?? []),
    [offset, setOffset] = useState<number | null>(saved ? saved.offset : 0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const loaded = useRef(saved?.loaded ?? false);
  useEffect(() => {
    if (!cache) return;
    cache.set(path, { expanded, items, offset, loaded: loaded.current && !busy && offset !== 0 });
    while (cache.size > 200) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  }, [cache, path, expanded, items, offset, busy]);
  const load = useCallback(
    async (start: number): Promise<void> => {
      if (busy) return;
      setBusy(true);
      setError('');
      try {
        const result = await call('nas:directory', {
          id,
          relativePath: path,
          offset: start,
          foldersOnly: true,
        });
        setItems((old) => (start === 0 ? result.entries : [...old, ...result.entries]));
        setOffset(result.nextOffset);
      } catch (reason) {
        setError(errorText(reason));
      } finally {
        setBusy(false);
      }
    },
    [busy, id, path],
  );
  const autoOpen = depth === 0 || current.startsWith(path + '\\');
  useEffect(() => {
    if (!autoOpen || loaded.current) return;
    const timer = setTimeout(() => {
      loaded.current = true;
      setExpanded(true);
      void load(0);
    }, 0);
    return () => clearTimeout(timer);
  }, [autoOpen, load]);
  return (
    <div role="treeitem" aria-expanded={expanded} aria-selected={path === current}>
      <div
        className={`nas-tree-row ${path === current ? 'is-current' : ''}`}
        style={{ paddingLeft: depth * 12 }}
        {...dropTarget?.(path)}
      >
        <button
          type="button"
          aria-label={`${name} ${expanded ? '접기' : '펼치기'}`}
          disabled={disabled || busy || depth >= 32}
          onClick={() => {
            setExpanded(!expanded);
            if (!expanded && offset === 0) void load(0);
          }}
        >
          {expanded ? '⌄' : '›'}
        </button>
        <button type="button" disabled={disabled} onClick={() => onSelect(path)}>
          <Icon name="folder" size={16} />
          <span title={name}>{name}</span>
        </button>
      </div>
      {expanded && (
        <div role="group">
          {items
            .filter((item) => item.kind === 'folder')
            .sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }))
            .map((item) => (
              <Folder
                key={item.relativePath}
                id={id}
                name={item.name}
                path={item.relativePath}
                current={current}
                onSelect={onSelect}
                depth={depth + 1}
                disabled={disabled}
                dropTarget={dropTarget}
                cache={cache}
              />
            ))}
          {busy && <p className="nas-tree-note">읽는 중…</p>}
          {error && (
            <p className="nas-tree-note" role="alert">
              {error}
              <button onClick={() => void load(offset ?? 0)}>다시 시도</button>
            </p>
          )}
          {offset !== null && !busy && (
            <button
              className="nas-tree-note"
              disabled={offset > 100000}
              onClick={() => void load(offset)}
            >
              폴더 더 보기
            </button>
          )}
        </div>
      )}
    </div>
  );
}
