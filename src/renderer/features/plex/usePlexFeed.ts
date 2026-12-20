import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlexItem, PlexListRequest } from '../../../shared/plex';
import { call } from '../../api';
import { nasErrorText } from '../nas/explorerModel';

interface Feed {
  key: string;
  items: PlexItem[];
  total: number;
  nextOffset: number | null;
  loading: boolean;
  error: string;
}
interface Session {
  key: string;
  request: Omit<PlexListRequest, 'offset'>;
  active: boolean;
  pending: boolean;
  nextOffset: number | null;
  error: boolean;
  ids: Set<string>;
}
export function usePlexFeed({
  enabled,
  context,
  libraryId,
  parentId,
  search,
  revision,
}: {
  enabled: boolean;
  context: string | undefined;
  libraryId: string;
  parentId: string | undefined;
  search: string;
  revision: number;
}) {
  const key = JSON.stringify([enabled, context, libraryId, parentId, search, revision]);
  const [feed, setFeed] = useState<Feed>({
    key: '',
    items: [],
    total: 0,
    nextOffset: null,
    loading: false,
    error: '',
  });
  const current = useRef<Session | null>(null);
  const load = useCallback(async (session: Session): Promise<void> => {
    if (!session.active || session.pending || session.nextOffset === null) return;
    const offset = session.nextOffset;
    session.pending = true;
    session.error = false;
    setFeed((old) => ({
      ...(old.key === session.key ? old : { key: session.key, items: [], total: 0, nextOffset: 0 }),
      loading: true,
      error: '',
    }));
    const valid = (): boolean => session.active && current.current === session;
    try {
      const page = await call('plex:list', { ...session.request, offset });
      if (!valid()) return;
      const next =
        page.items.length && page.nextOffset !== null && page.nextOffset > offset
          ? page.nextOffset
          : null;
      const before = session.ids.size;
      for (const item of page.items) session.ids.add(item.id);
      session.nextOffset = offset > 0 && session.ids.size === before ? null : next;
      const nextOffset = session.nextOffset;
      setFeed((old) => {
        const items = new Map(
          (old.key === session.key ? old.items : []).map((item) => [item.id, item]),
        );
        for (const item of page.items) items.set(item.id, item);
        return {
          key: session.key,
          items: [...items.values()],
          total: page.total,
          nextOffset,
          loading: false,
          error: '',
        };
      });
    } catch (reason) {
      if (valid()) {
        session.error = true;
        setFeed((old) => ({ ...old, loading: false, error: nasErrorText(reason) }));
      }
    } finally {
      session.pending = false;
    }
  }, []);
  useEffect(() => {
    if (!enabled || !context || !libraryId) {
      current.current = null;
      return;
    }
    const session: Session = {
      key,
      request: { context, ...(parentId ? { parentId } : { libraryId }), search },
      active: true,
      pending: false,
      nextOffset: 0,
      error: false,
      ids: new Set(),
    };
    current.current = session;
    queueMicrotask(() => {
      if (session.active) void load(session);
    });
    return () => {
      session.active = false;
    };
  }, [key, enabled, context, libraryId, parentId, search, load]);
  const more = useCallback((): void => {
    const session = current.current;
    if (session && !session.error) void load(session);
  }, [load]);
  const retry = useCallback((): void => {
    const session = current.current;
    if (session) void load(session);
  }, [load]);
  const update = useCallback((id: string, patch: Partial<PlexItem>): void => {
    setFeed((old) => ({
      ...old,
      items: old.items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  }, []);
  const visible =
    feed.key === key
      ? feed
      : { key, items: [], total: 0, nextOffset: null, loading: enabled, error: '' };
  return { ...visible, more, retry, update };
}
