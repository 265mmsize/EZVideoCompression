import { useState } from 'react';
import { parseTimecode, timecode } from '../../shared/precisionEdit';
import { Button } from '../components/ui';
import './PrecisionEditBar.css';

export function PrecisionEditBar({
  fps,
  position,
  total,
  onSeek,
  onStep,
  onEdit,
  selected,
  snap,
  onSnap,
}: {
  fps: number;
  position: number;
  total: number;
  onSeek: (value: number) => void;
  onStep: (frames: number) => void;
  onEdit: (mode: 'slip' | 'roll', frames: number) => void;
  selected: boolean;
  snap: boolean;
  onSnap: () => void;
}) {
  const [draft, setDraft] = useState<string | null>(null),
    [error, setError] = useState('');
  const [mode, setMode] = useState<'slip' | 'roll'>('slip'),
    [step, setStep] = useState(1);
  const seek = () => {
    const value = parseTimecode(draft ?? timecode(position, fps), fps);
    if (value === null || value > total) {
      setError('프로젝트 범위의 HH:MM:SS:FF를 입력하세요.');
      return;
    }
    setError('');
    setDraft(null);
    onSeek(value);
  };
  return (
    <section className="precision-bar" aria-label="정밀 편집">
      <div className="precision-transport">
        <Button onClick={() => onStep(-1)} disabled={!total} aria-label="이전 시퀀스 프레임">
          ◀ 1F
        </Button>
        <label>
          타임코드
          <input
            aria-label="시퀀스 타임코드"
            value={draft ?? timecode(position, fps)}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') seek();
              if (e.key === 'Escape') {
                setDraft(null);
                setError('');
              }
            }}
          />
        </label>
        <Button onClick={seek} disabled={!total}>
          타임코드 이동
        </Button>
        <Button onClick={() => onStep(1)} disabled={!total} aria-label="다음 시퀀스 프레임">
          1F ▶
        </Button>
        <span>
          {fps} fps · NDF · 전체 {timecode(total, fps)}
        </span>
        <Button aria-pressed={snap} onClick={onSnap}>
          스냅 {snap ? '켜짐' : '꺼짐'} (N)
        </Button>
      </div>
      <div className="precision-trim">
        <label>
          정밀 트림
          <select
            aria-label="정밀 트림 방식"
            value={mode}
            onChange={(e) => setMode(e.target.value === 'roll' ? 'roll' : 'slip')}
          >
            <option value="slip">슬립 · 길이 유지, 원본 구간 이동</option>
            <option value="roll">롤링 · 오른쪽 컷 이동, 전체 길이 유지</option>
          </select>
        </label>
        <label>
          프레임 수
          <select
            aria-label="트림 프레임 수"
            value={step}
            onChange={(e) => setStep(Number(e.target.value))}
          >
            {[1, 5, 10, 30].map((n) => (
              <option key={n} value={n}>
                {n}F
              </option>
            ))}
          </select>
        </label>
        <Button
          disabled={!selected}
          onClick={() => onEdit(mode, -step)}
          aria-label="정밀 트림 뒤로"
        >
          −{step}F
        </Button>
        <Button
          disabled={!selected}
          onClick={() => onEdit(mode, step)}
          aria-label="정밀 트림 앞으로"
        >
          +{step}F
        </Button>
        <small>메인 클립 선택 · 원본 여유 구간까지 제한 · Ctrl+Z로 복원</small>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
