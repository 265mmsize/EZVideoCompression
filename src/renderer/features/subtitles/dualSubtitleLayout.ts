import { useSyncExternalStore } from 'react';

export const translationLanguages = [
  ['ko', '한국어'],
  ['en', '영어'],
  ['ja', '일본어'],
  ['zh-Hans', '중국어 간체'],
  ['zh-Hant', '중국어 번체'],
  ['fr', '프랑스어'],
  ['de', '독일어'],
  ['es', '스페인어'],
  ['th', '태국어'],
  ['vi', '베트남어'],
] as const;
export type TranslationLanguage = (typeof translationLanguages)[number][0];
export interface DualSubtitleLayout {
  enabled: boolean;
  to: TranslationLanguage;
  primaryX: number;
  primaryY: number;
  secondaryX: number;
  secondaryY: number;
  fontSize: number;
  showOriginal: boolean;
  showTranslation: boolean;
  adjust: boolean;
}
export const defaultDualLayout: Readonly<DualSubtitleLayout> = {
  enabled: false,
  to: 'ko',
  primaryX: 50,
  primaryY: 90,
  secondaryX: 50,
  secondaryY: 10,
  fontSize: 24,
  showOriginal: true,
  showTranslation: true,
  adjust: false,
};
const key = 'videoslim-dual-subtitle-layout-v1';
const listeners = new Set<() => void>();
let snapshot: DualSubtitleLayout | undefined;
function number(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}
export function normalizeDualSubtitleLayout(value: unknown): DualSubtitleLayout {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  return {
    enabled: raw.enabled === true,
    to: translationLanguages.some(([lang]) => lang === raw.to)
      ? (raw.to as TranslationLanguage)
      : 'ko',
    primaryX: number(raw.primaryX, 50, 0, 100),
    primaryY: number(raw.primaryY, 90, 0, 100),
    secondaryX: number(raw.secondaryX, 50, 0, 100),
    secondaryY: number(raw.secondaryY, 10, 0, 100),
    fontSize: number(raw.fontSize, 24, 12, 60),
    showOriginal: raw.showOriginal !== false,
    showTranslation: raw.showTranslation !== false,
    adjust: raw.adjust === true,
  };
}
function get(): DualSubtitleLayout {
  if (snapshot) return snapshot;
  try {
    const raw = localStorage.getItem(key);
    snapshot =
      raw && raw.length <= 4096
        ? normalizeDualSubtitleLayout(JSON.parse(raw))
        : normalizeDualSubtitleLayout(null);
  } catch {
    snapshot = normalizeDualSubtitleLayout(null);
  }
  return snapshot;
}
export function setDualSubtitleLayout(patch: Partial<DualSubtitleLayout>, persist = true): void {
  snapshot = normalizeDualSubtitleLayout({ ...get(), ...patch });
  if (persist) {
    try {
      localStorage.setItem(key, JSON.stringify({ ...snapshot, adjust: false }));
    } catch {
      /* Layout changes still work when storage is unavailable. */
    }
  }
  for (const notify of listeners) notify();
}
export function setPlayerTranslationVisible(visible: boolean): void {
  setDualSubtitleLayout({ showTranslation: visible, ...(visible ? { enabled: true } : {}) });
}
export function useDualSubtitleLayout(): DualSubtitleLayout {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get,
    () => defaultDualLayout,
  );
}
