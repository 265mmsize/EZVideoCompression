import { expect, it } from 'vitest';
import {
  adjacentVideo,
  createPlaybackSession,
} from '../../src/renderer/features/playback/playbackSession';

it('keeps a stable unique queue without mutating the selected library results', () => {
  const items = [
    { id: 'first', fileName: '첫 영상' },
    { id: 'second', fileName: '다음 영상' },
    { id: 'first', fileName: '첫 영상' },
  ];
  const session = createPlaybackSession('first', items, 3);
  expect(session.items.map((item) => item.id)).toEqual(['first', 'second']);
  expect(items).toHaveLength(3);
  expect(session.revision).toBe(3);
  expect(adjacentVideo(session, -1)).toBeNull();
  expect(adjacentVideo(session, 1)?.id).toBe('second');
  expect(adjacentVideo({ ...session, currentId: 'second' }, 1)).toBeNull();
});
it('rejects selections outside their queue and never returns a neighbour for a stale current ID', () => {
  expect(() => createPlaybackSession('missing', [{ id: 'first', fileName: '영상' }], 1)).toThrow();
  expect(
    adjacentVideo(
      { currentId: 'stale', items: [{ id: 'first', fileName: '영상' }], revision: 1 },
      1,
    ),
  ).toBeNull();
});
