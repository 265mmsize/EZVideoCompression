import { useState, type ReactNode } from 'react';
import { call } from '../../api';
import { Button } from '../../components/ui';
import { NasDialog } from '../nas/NasDialog';
import { nasErrorText } from '../nas/explorerModel';
import {
  defaultDualLayout,
  setDualSubtitleLayout,
  translationLanguages,
  type DualSubtitleLayout,
  type TranslationLanguage,
} from './dualSubtitleLayout';
import type { TranslationStatus } from './useDualSubtitles';
import './dualSubtitles.css';
import { PlayerTranslationVisibility } from './PlayerTranslationVisibility';
export function DualSubtitleControls({
  layout,
  status,
  settingsChanged,
  error = '',
  pending = false,
  hasTrack = true,
  allowDrag = true,
}: {
  layout: DualSubtitleLayout;
  status: TranslationStatus | null;
  settingsChanged: (value: TranslationStatus) => void;
  error?: string;
  pending?: boolean;
  hasTrack?: boolean;
  allowDrag?: boolean;
}): ReactNode {
  const [settingsOpen, setSettingsOpen] = useState(false);
  return (
    <details className="dual-subtitle-controls">
      <summary>이중 자막 · 원문과 실시간 번역</summary>
      <div className="dual-subtitle-options">
        <label className="dual-subtitle-check">
          <input
            type="checkbox"
            checked={layout.enabled}
            onChange={(event) => setDualSubtitleLayout({ enabled: event.target.checked })}
          />
          이중 자막 표시
        </label>
        <label>
          번역 언어
          <select
            aria-label="번역 대상 언어"
            value={layout.to}
            onChange={(event) =>
              setDualSubtitleLayout({ to: event.target.value as TranslationLanguage })
            }
          >
            {translationLanguages.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <Button disabled={!status} onClick={() => setSettingsOpen(true)}>
          번역 서비스 설정
        </Button>
      </div>
      {!hasTrack && (
        <p>
          번역할 텍스트 자막을 먼저 선택하세요. 음성 인식이나 이미지 자막 OCR은 수행하지 않습니다.
        </p>
      )}
      {layout.enabled && !status?.enabled && (
        <p>
          원문은 계속 표시합니다. 실시간 번역은 번역 서비스 설정에서 Google Cloud 연결을 허용한 뒤
          사용할 수 있습니다.
        </p>
      )}
      {layout.enabled && layout.showTranslation && status?.enabled && (
        <p>{pending ? '번역 중 · 원문 표시 유지' : '현재 문장과 다음 최대 3문장을 번역합니다.'}</p>
      )}
      {layout.enabled && !layout.showTranslation && (
        <p>번역 자막 표시가 꺼져 있습니다. 원문 자막을 유지합니다.</p>
      )}
      <div className="dual-subtitle-options">
        <label className="dual-subtitle-check">
          <input
            type="checkbox"
            checked={layout.showOriginal}
            onChange={(event) => setDualSubtitleLayout({ showOriginal: event.target.checked })}
          />
          원문 표시
        </label>
        <PlayerTranslationVisibility />
        {allowDrag && (
          <label className="dual-subtitle-check">
            <input
              type="checkbox"
              checked={layout.adjust}
              onChange={(event) => setDualSubtitleLayout({ adjust: event.target.checked })}
            />
            화면에서 자막 끌기
          </label>
        )}
      </div>
      <div className="dual-subtitle-position-grid">
        {(['primaryX', 'primaryY', 'secondaryX', 'secondaryY', 'fontSize'] as const).map(
          (field) => {
            const labels = {
              primaryX: '원문 가로 위치',
              primaryY: '원문 세로 위치',
              secondaryX: '번역 가로 위치',
              secondaryY: '번역 세로 위치',
              fontSize: '이중 자막 글자 크기',
            };
            return (
              <label key={field}>
                {labels[field]}{' '}
                <span>
                  {Math.round(layout[field])}
                  {field === 'fontSize' ? 'px' : '%'}
                </span>
                <input
                  type="range"
                  aria-label={labels[field]}
                  min={field === 'fontSize' ? 12 : 0}
                  max={field === 'fontSize' ? 60 : 100}
                  step={1}
                  value={layout[field]}
                  onChange={(event) =>
                    setDualSubtitleLayout({ [field]: Number(event.target.value) })
                  }
                />
              </label>
            );
          },
        )}
      </div>
      <div className="dual-subtitle-options">
        <Button
          onClick={() =>
            setDualSubtitleLayout({ primaryX: 50, primaryY: 90, secondaryX: 50, secondaryY: 10 })
          }
        >
          원문 아래 · 번역 위
        </Button>
        <Button
          onClick={() =>
            setDualSubtitleLayout({ primaryX: 50, primaryY: 10, secondaryX: 50, secondaryY: 90 })
          }
        >
          원문 위 · 번역 아래
        </Button>
        <Button
          onClick={() =>
            setDualSubtitleLayout({
              primaryX: layout.secondaryX,
              primaryY: layout.secondaryY,
              secondaryX: layout.primaryX,
              secondaryY: layout.primaryY,
            })
          }
        >
          두 위치 맞바꾸기
        </Button>
        <Button
          onClick={() =>
            setDualSubtitleLayout({
              ...defaultDualLayout,
              to: layout.to,
              enabled: layout.enabled,
              showOriginal: layout.showOriginal,
              showTranslation: layout.showTranslation,
            })
          }
        >
          배치 초기화
        </Button>
      </div>
      <p>번역을 기다리거나 서비스가 꺼져 있으면 원문을 유지합니다. 배치는 현재 PC에 기억합니다.</p>
      {error && (
        <p role="alert" className="dual-subtitle-error">
          {error}
        </p>
      )}
      {settingsOpen && status && (
        <TranslationSettings
          initial={status}
          saved={settingsChanged}
          close={() => setSettingsOpen(false)}
        />
      )}
    </details>
  );
}
export function TranslationSettings({
  initial,
  saved,
  close,
  inline = false,
}: {
  initial: TranslationStatus;
  saved: (value: TranslationStatus) => void;
  close: () => void;
  inline?: boolean;
}): ReactNode {
  const [enabled, setEnabled] = useState(initial.enabled),
    [key, setKey] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const form = (
    <form
      className="dual-subtitle-settings"
      onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        setError('');
        setMessage('');
        void call('translator:configure', {
          enabled,
          ...(key.trim() ? { apiKey: key.trim() } : {}),
          region: '',
        })
          .then((value) => {
            setKey('');
            saved(value);
            if (inline)
              setMessage(
                value.enabled
                  ? 'Google 번역 설정을 저장했습니다.'
                  : 'Google 번역을 끄고 보관 키를 삭제했습니다.',
              );
            else close();
          })
          .catch((reason: unknown) => setError(nasErrorText(reason)))
          .finally(() => setBusy(false));
      }}
    >
      <label className="dual-subtitle-check">
        <input
          type="checkbox"
          checked={enabled}
          disabled={busy}
          onChange={(event) => setEnabled(event.target.checked)}
        />
        Google Cloud 자막 텍스트 번역 허용
      </label>
      <p>
        현재 자막 문장과 소량의 다음 문장을 Google Cloud Translation으로 전송합니다. 영상·음성·NAS
        비밀번호는 전송하지 않습니다. 음성 인식이나 자막 파일 자동 생성은 하지 않습니다.
      </p>
      <label>
        Google Cloud Translation 키
        <input
          type="password"
          autoComplete="off"
          disabled={busy}
          value={key}
          onChange={(event) => setKey(event.target.value)}
          placeholder={
            initial.configured
              ? '암호화 보관 중 · 변경할 때만 입력'
              : 'Google Cloud Translation API 키'
          }
          maxLength={2048}
        />
      </label>
      <p>
        키는 Windows 암호화 저장소에 보관하며 다시 표시하지 않습니다. 허용을 끄고 저장하면 보관한
        키를 삭제합니다. 사용량과 비용은 Google Cloud 구독 정책을 따릅니다.
      </p>
      {error && (
        <p role="alert" className="dual-subtitle-error">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      <Button type="submit" variant="primary" disabled={busy}>
        번역 설정 저장
      </Button>
    </form>
  );
  return inline ? (
    form
  ) : (
    <NasDialog
      title="실시간 자막 번역 설정"
      onClose={() => {
        if (!busy) close();
      }}
    >
      {form}
    </NasDialog>
  );
}
