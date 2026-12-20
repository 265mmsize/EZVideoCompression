import { useEffect, useRef, useState } from 'react';
import type { EditClip } from '../../shared/types/domain';
import { clipDur } from './editOps';
import { Button } from '../components/ui';

export function ClipEditDialog({
  clip,
  mode,
  onApply,
  onClose,
}: {
  clip: EditClip;
  mode: 'rename' | 'duration';
  onApply: (patch: Partial<EditClip>) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(clip.label ?? clip.fileName);
  const [duration, setDuration] = useState(String(Number(clipDur(clip).toFixed(6))));
  const [error, setError] = useState('');
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  const maximum = clip.still ? 3600 : (clip.sourceDurationSec - clip.inSec) / clip.speed;
  return (
    <dialog
      ref={dialog}
      className="editor-clip-dialog"
      aria-labelledby="clip-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (mode === 'rename') {
            onApply({ label: name.trim() });
            onClose();
            return;
          }
          const value = Number(duration);
          if (!Number.isFinite(value) || value < 0.2 || value > maximum) {
            setError(`0.2초부터 ${maximum.toFixed(3)}초 사이로 입력하세요.`);
            return;
          }
          onApply(
            clip.still
              ? { stillSec: value }
              : { outSec: Math.min(clip.sourceDurationSec, clip.inSec + value * clip.speed) },
          );
          onClose();
        }}
      >
        <h3 id="clip-dialog-title">{mode === 'rename' ? '클립 이름 바꾸기' : '클립 기간 편집'}</h3>
        {mode === 'rename' ? (
          <label>
            클립 이름
            <input
              autoFocus
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        ) : (
          <>
            <label>
              길이(초)
              <input
                autoFocus
                type="number"
                min="0.2"
                max={maximum}
                step="any"
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
              />
            </label>
            <p>원본 시작점을 유지하며 끝점을 조정합니다. 최대 {maximum.toFixed(3)}초</p>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <footer>
          <Button type="button" onClick={onClose}>
            취소
          </Button>
          <Button type="submit" variant="primary">
            적용
          </Button>
        </footer>
      </form>
    </dialog>
  );
}
