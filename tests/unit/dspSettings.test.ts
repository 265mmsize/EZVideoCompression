import { afterEach, expect, it, vi } from 'vitest';
import {
  DEFAULT_DSP,
  normalizeDsp,
  getDsp,
  setDsp,
  subscribeDsp,
} from '../../src/renderer/features/audio/dspSettings';

afterEach(() => {
  vi.unstubAllGlobals();
  setDsp(DEFAULT_DSP);
});
it('bounds invalid persisted parameters and keeps the default playback bypassed', () => {
  expect(normalizeDsp(null)).toEqual(DEFAULT_DSP);
  expect(
    normalizeDsp({ enabled: 'yes', voiceAmount: Infinity, spatialAmount: 150, ceilingDb: -99 }),
  ).toMatchObject({ enabled: false, voiceAmount: 50, spatialAmount: 100, ceilingDb: -12 });
  expect(normalizeDsp({ voiceAmount: -1, ceilingDb: 0 })).toMatchObject({
    voiceAmount: 0,
    ceilingDb: -0.3,
  });
});
it('updates all active processors even when saving settings is unavailable', () => {
  vi.stubGlobal('localStorage', {
    setItem: () => {
      throw Error('unavailable');
    },
  });
  const changed = vi.fn();
  const off = subscribeDsp(changed);
  setDsp({ enabled: true, voice: true });
  expect(changed).toHaveBeenCalledTimes(1);
  expect(getDsp()).toMatchObject({ enabled: true, voice: true });
  off();
  setDsp({ enabled: false });
  expect(changed).toHaveBeenCalledTimes(1);
});
