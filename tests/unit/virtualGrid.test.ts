import { expect, it } from 'vitest';
import { gridWindow } from '../../src/renderer/features/plex/virtualGrid';

it('bounds rendered cards for 10,000 items and reaches both ends without losing records', () => {
  for (const width of [320, 800, 1920, 3840]) {
    const first = gridWindow(10000, width, 0, 1080);
    const last = gridWindow(10000, width, first.height - 1080, 1080);
    expect(first.start).toBe(0);
    expect(last.end).toBe(10000);
    expect(first.end - first.start).toBeLessThan(250);
    expect(last.end - last.start).toBeLessThan(250);
    expect(last.height).toBe(first.height);
  }
});

it('clamps windows after a long list is replaced by a short search result', () => {
  expect(gridWindow(3, 800, 100000, 800)).toMatchObject({ start: 0, end: 3 });
  expect(gridWindow(0, 800, 100000, 800)).toMatchObject({ start: 0, end: 0, height: 0 });
});
