import type { ReactNode } from 'react';
import { DualSubtitleControls } from './DualSubtitleControls';
import { useDualSubtitleLayout } from './dualSubtitleLayout';
import { nativeSubtitleActions, useNativeSubtitleView } from './nativeDualSubtitleStore';

/** Controls subscribe to the App runtime; navigating away cannot stop captions. */
export function NativeDualSubtitlePanel({
  itemId,
  mediaSession,
}: {
  itemId: string;
  mediaSession: string;
}): ReactNode {
  const view = useNativeSubtitleView();
  const layout = useDualSubtitleLayout();
  const identity = { itemId, mediaSession };
  if (view?.itemId !== itemId || view.mediaSession !== mediaSession) return null;
  return (
    <div className="native-dual-subtitle-panel">
      <div className="dual-subtitle-options">
        <label>
          번역할 텍스트 자막{' '}
          <select
            aria-label="네이티브 번역 자막"
            value={view.selected}
            onChange={(event) => nativeSubtitleActions(identity)?.selectTrack(event.target.value)}
          >
            <option value="">자막 선택</option>
            {view.tracks.map((track) => (
              <option key={track.id} value={track.id}>
                {track.fileName}
              </option>
            ))}
          </select>
        </label>
        <label>
          자막 시간 보정{' '}
          <input
            aria-label="네이티브 번역 자막 싱크"
            type="number"
            step={0.1}
            min={-600}
            max={600}
            value={view.offset}
            onChange={(event) =>
              nativeSubtitleActions(identity)?.setOffset(Number(event.target.value))
            }
          />
          초
        </label>
      </div>
      <DualSubtitleControls
        layout={layout}
        status={view.status}
        settingsChanged={(value) => nativeSubtitleActions(identity)?.settingsChanged(value)}
        error={view.error}
        pending={view.pending}
        hasTrack={view.hasTrack}
        allowDrag={false}
      />
    </div>
  );
}
