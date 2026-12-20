import { expect, it } from 'vitest';
import { normalizeDualSubtitleLayout } from '../../src/renderer/features/subtitles/dualSubtitleLayout';
it('keeps independent freely positionable original and translated captions within viewport bounds', () => {
  expect(
    normalizeDualSubtitleLayout({
      enabled: true,
      primaryX: -10,
      primaryY: 120,
      secondaryX: 33,
      secondaryY: 72,
      fontSize: 500,
      to: 'ja',
    }),
  ).toMatchObject({
    enabled: true,
    primaryX: 0,
    primaryY: 100,
    secondaryX: 33,
    secondaryY: 72,
    fontSize: 60,
    to: 'ja',
  });
});
it('recovers safe defaults from malformed saved layout without silently enabling translation', () => {
  expect(
    normalizeDualSubtitleLayout({
      enabled: 'true',
      primaryX: NaN,
      primaryY: Infinity,
      fontSize: 0,
      to: 'unsupported',
    }),
  ).toMatchObject({ enabled: false, primaryX: 50, primaryY: 90, fontSize: 12, to: 'ko' });
  expect(normalizeDualSubtitleLayout(null)).toMatchObject({
    enabled: false,
    secondaryY: 10,
    showOriginal: true,
    showTranslation: true,
  });
});
