import { describe, expect, it, vi } from 'vitest';
import {
  bindNativeSubtitleRuntime,
  nativeSubtitleActions,
  notifyNativeSubtitleApplied,
} from '../../src/renderer/features/subtitles/nativeDualSubtitleStore';

function actions() {
  return {
    selectTrack: vi.fn(),
    setOffset: vi.fn(),
    settingsChanged: vi.fn(),
    onlineApplied: vi.fn(),
  };
}
describe('App lifetime native subtitle runtime', () => {
  it('routes late online application notifications only to the captured media session', () => {
    const first = { itemId: 'nas:fixture', mediaSession: 'first-file-session' };
    const second = { itemId: first.itemId, mediaSession: 'second-file-session' };
    const oldActions = actions(),
      currentActions = actions();
    const disposeOld = bindNativeSubtitleRuntime(first, Symbol('old'), oldActions);
    const disposeCurrent = bindNativeSubtitleRuntime(second, Symbol('current'), currentActions);
    try {
      notifyNativeSubtitleApplied(first.itemId, first.mediaSession, 'late-subtitle');
      expect(currentActions.onlineApplied).not.toHaveBeenCalled();
      expect(oldActions.onlineApplied).not.toHaveBeenCalled();
      notifyNativeSubtitleApplied(second.itemId, second.mediaSession, 'current-subtitle');
      expect(currentActions.onlineApplied).toHaveBeenCalledWith('current-subtitle');
      expect(nativeSubtitleActions(first)).toBeNull();
    } finally {
      disposeOld();
      disposeCurrent();
    }
  });
  it('keeps the current runtime when an older runtime cleans up and releases it on App unmount', () => {
    const identity = { itemId: 'nas:fixture', mediaSession: 'same-session' };
    const disposeOld = bindNativeSubtitleRuntime(identity, Symbol('old'), actions());
    const currentActions = actions();
    const disposeCurrent = bindNativeSubtitleRuntime(identity, Symbol('current'), currentActions);
    disposeOld();
    expect(nativeSubtitleActions(identity)).toBe(currentActions);
    disposeCurrent();
    expect(nativeSubtitleActions(identity)).toBeNull();
    notifyNativeSubtitleApplied(identity.itemId, identity.mediaSession, 'after-lock');
    expect(currentActions.onlineApplied).not.toHaveBeenCalled();
  });
});
