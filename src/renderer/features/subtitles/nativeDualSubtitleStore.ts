import { useSyncExternalStore } from 'react';
import type { TranslatorStatus } from '../../../shared/translation';

export interface NativeTextTrack {
  id: string;
  fileName: string;
  text: string;
  language: string | null;
  format: 'srt' | 'webvtt' | 'ass' | 'ssa';
}
interface RuntimeIdentity {
  itemId: string;
  mediaSession: string;
}
export interface NativeSubtitleView extends RuntimeIdentity {
  tracks: NativeTextTrack[];
  selected: string;
  offset: number;
  status: TranslatorStatus | null;
  pending: boolean;
  error: string;
  hasTrack: boolean;
}
interface RuntimeActions {
  selectTrack: (id: string) => void;
  setOffset: (value: number) => void;
  settingsChanged: (value: TranslatorStatus) => void;
  onlineApplied: (subtitleId: string) => void;
}
interface Runtime extends RuntimeIdentity {
  owner: symbol;
  actions: RuntimeActions;
}
const listeners = new Set<() => void>();
let runtime: Runtime | null = null;
let snapshot: NativeSubtitleView | null = null;
const notify = (): void => {
  for (const listener of listeners) listener();
};
function matches(identity: RuntimeIdentity): boolean {
  return runtime?.itemId === identity.itemId && runtime.mediaSession === identity.mediaSession;
}
/** The App owns one runtime. Controls can disappear without owning caption playback. */
export function bindNativeSubtitleRuntime(
  identity: RuntimeIdentity,
  owner: symbol,
  actions: RuntimeActions,
): () => void {
  runtime = { ...identity, owner, actions };
  snapshot = null;
  notify();
  return () => {
    if (runtime?.owner !== owner) return;
    runtime = null;
    snapshot = null;
    notify();
  };
}
export function publishNativeSubtitleView(owner: symbol, view: NativeSubtitleView): void {
  if (runtime?.owner !== owner || !matches(view)) return;
  snapshot = view;
  notify();
}
export function nativeSubtitleActions(identity: RuntimeIdentity): RuntimeActions | null {
  return matches(identity) ? (runtime?.actions ?? null) : null;
}
/** The caller must retain the session captured when the online dialog was opened. */
export function notifyNativeSubtitleApplied(
  itemId: string,
  mediaSession: string,
  subtitleId: string,
): void {
  nativeSubtitleActions({ itemId, mediaSession })?.onlineApplied(subtitleId);
}
export function useNativeSubtitleView(): NativeSubtitleView | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => snapshot,
    () => null,
  );
}
