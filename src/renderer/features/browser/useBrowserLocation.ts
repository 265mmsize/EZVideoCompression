import { useCallback, useState } from 'react';
import { useBrowserState } from './BrowserSessionContext';

export function useBrowserLocation<T>(key: string, initial: T) {
  const [history, setHistory] = useBrowserState(key, { entries: [initial], index: 0 });
  const navigate = useCallback(
    (location: T): void => {
      setHistory((old) => {
        if (JSON.stringify(old.entries[old.index]) === JSON.stringify(location)) return old;
        const entries = [...old.entries.slice(0, old.index + 1), location].slice(-100);
        return { entries, index: entries.length - 1 };
      });
    },
    [setHistory],
  );
  return {
    location: history.entries[history.index] ?? initial,
    navigate,
    back:
      history.index > 0 ? () => setHistory((old) => ({ ...old, index: old.index - 1 })) : undefined,
    forward:
      history.index < history.entries.length - 1
        ? () => setHistory((old) => ({ ...old, index: old.index + 1 }))
        : undefined,
  };
}

export function useBrowserAddress(path: string) {
  const [draft, setDraft] = useState({ path, value: path });
  return [
    draft.path === path ? draft.value : path,
    (value: string) => setDraft({ path, value }),
  ] as const;
}
