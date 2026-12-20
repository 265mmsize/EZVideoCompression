export interface PlaybackListItem {
  id: string;
  fileName: string;
}
export interface PlaybackSession {
  currentId: string;
  items: PlaybackListItem[];
  revision: number;
}

/** Selection crosses workspaces as IDs and display names; media URLs are resolved by main. */
export function createPlaybackSession(
  currentId: string,
  items: readonly PlaybackListItem[],
  revision: number,
): PlaybackSession {
  const unique = new Map(items.map((item) => [item.id, { id: item.id, fileName: item.fileName }]));
  if (!unique.has(currentId)) throw new Error('선택한 영상이 재생 목록에 없습니다.');
  return { currentId, items: [...unique.values()], revision };
}
export function adjacentVideo(
  session: PlaybackSession,
  direction: -1 | 1,
): PlaybackListItem | null {
  const index = session.items.findIndex((item) => item.id === session.currentId);
  return index < 0 ? null : (session.items[index + direction] ?? null);
}
