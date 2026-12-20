export interface DspSettings {
  enabled: boolean;
  voice: boolean;
  normalize: boolean;
  limiter: boolean;
  spatial: boolean;
  voiceAmount: number;
  spatialAmount: number;
  ceilingDb: number;
}
export const DEFAULT_DSP: DspSettings = {
  enabled: false,
  voice: false,
  normalize: true,
  limiter: true,
  spatial: true,
  voiceAmount: 50,
  spatialAmount: 35,
  ceilingDb: -1,
};
export function normalizeDsp(raw: unknown): DspSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...DEFAULT_DSP };
  const input = raw as Record<string, unknown>;
  const flag = (key: 'enabled' | 'voice' | 'normalize' | 'limiter' | 'spatial'): boolean =>
    typeof input[key] === 'boolean' ? input[key] : DEFAULT_DSP[key];
  const number = (
    key: 'voiceAmount' | 'spatialAmount' | 'ceilingDb',
    min: number,
    max: number,
  ): number =>
    typeof input[key] === 'number' && Number.isFinite(input[key])
      ? Math.max(min, Math.min(max, input[key]))
      : DEFAULT_DSP[key];
  return {
    enabled: flag('enabled'),
    voice: flag('voice'),
    normalize: flag('normalize'),
    limiter: flag('limiter'),
    spatial: flag('spatial'),
    voiceAmount: number('voiceAmount', 0, 100),
    spatialAmount: number('spatialAmount', 0, 100),
    ceilingDb: number('ceilingDb', -12, -0.3),
  };
}
