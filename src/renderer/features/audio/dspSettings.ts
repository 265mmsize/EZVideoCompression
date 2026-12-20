import { useSyncExternalStore } from 'react';
import { DEFAULT_DSP, normalizeDsp, type DspSettings } from '../../../shared/audioDsp';
export { DEFAULT_DSP, normalizeDsp, type DspSettings } from '../../../shared/audioDsp';
const KEY = 'videoslim.audio.dsp.v1';
function read(): DspSettings {
  try {
    return normalizeDsp(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return { ...DEFAULT_DSP };
  }
}
let value = read();
const listeners = new Set<() => void>();
export const getDsp = (): DspSettings => value;
export function subscribeDsp(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function setDsp(patch: Partial<DspSettings>): void {
  value = normalizeDsp({ ...value, ...patch });
  try {
    localStorage.setItem(KEY, JSON.stringify(value));
  } catch {
    /* Playback remains available when storage is unavailable. */
  }
  for (const listener of listeners) listener();
}
export function useDsp(): DspSettings {
  return useSyncExternalStore(subscribeDsp, getDsp);
}
export const DSP_PRESETS: Readonly<Record<string, DspSettings>> = {
  음악: { ...DEFAULT_DSP, enabled: true, spatial: false, normalize: false },
  '영화 · 대사': { ...DEFAULT_DSP, enabled: true, voice: true, spatialAmount: 20 },
  '헤드폰 입체': { ...DEFAULT_DSP, enabled: true, normalize: false, spatialAmount: 55 },
  '야간 청취': { ...DEFAULT_DSP, enabled: true, voice: true, spatial: false, ceilingDb: -6 },
};
