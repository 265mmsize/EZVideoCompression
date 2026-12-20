import type { ReactNode } from 'react';
import { setPlayerTranslationVisible, useDualSubtitleLayout } from './dualSubtitleLayout';

export function PlayerTranslationVisibility(): ReactNode {
  const layout = useDualSubtitleLayout();
  return (
    <label className="dual-subtitle-check">
      <input
        type="checkbox"
        checked={layout.enabled && layout.showTranslation}
        onChange={(event) => setPlayerTranslationVisible(event.target.checked)}
      />
      플레이어에 실시간 번역 자막 표시
    </label>
  );
}
