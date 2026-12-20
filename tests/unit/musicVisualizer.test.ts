import { expect, it } from 'vitest';
import { readVisualBands } from '../../src/renderer/features/music/visualizerAnalysis';
it('maps a real FFT bin to the correct frequency and responds in log-spaced display bands', () => {
  const bins = new Uint8Array(1024),
    bands = new Float32Array(80);
  bins[94] = 230;
  expect(readVisualBands(bins, bands, 48000)).toBeCloseTo(2203.125);
  expect(Math.max(...bands)).toBeGreaterThan(0.4);
  const peak = bands.findIndex((value) => value === Math.max(...bands));
  expect(peak).toBeGreaterThan(40);
  expect(peak).toBeLessThan(65);
});
it('does not invent activity for silence and releases old band energy', () => {
  const bins = new Uint8Array(1024),
    bands = new Float32Array(80);
  bands.fill(1);
  for (let i = 0; i < 100; i++) expect(readVisualBands(bins, bands, 48000)).toBe(0);
  expect(Math.max(...bands)).toBeLessThan(0.0001);
});
