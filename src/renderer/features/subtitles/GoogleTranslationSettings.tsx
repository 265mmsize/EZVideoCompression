import { useEffect, useState, type ReactNode } from 'react';
import type { TranslatorStatus } from '../../../shared/translation';
import { call } from '../../api';
import { Button } from '../../components/ui';
import { TranslationSettings } from './DualSubtitleControls';
import { nasErrorText } from '../nas/explorerModel';
import { notifyTranslatorSettingsChanged } from './useDualSubtitles';
import { PlayerTranslationVisibility } from './PlayerTranslationVisibility';
import {
  setDualSubtitleLayout,
  translationLanguages,
  useDualSubtitleLayout,
  type TranslationLanguage,
} from './dualSubtitleLayout';

export function GoogleTranslationSettings(): ReactNode {
  const layout = useDualSubtitleLayout();
  const [status, setStatus] = useState<TranslatorStatus | null>(null);
  const [error, setError] = useState(''),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    let alive = true;
    void call('translator:status')
      .then((value) => {
        if (alive) {
          setStatus(value);
          setError('');
        }
      })
      .catch((reason: unknown) => {
        if (alive) setError(nasErrorText(reason));
      });
    return () => {
      alive = false;
    };
  }, [revision]);
  return (
    <section
      aria-label="Google 자막 번역 설정"
      className="space-y-3 rounded-lg border border-[var(--c-border)] bg-[var(--c-surface)] p-4"
    >
      <h2 className="text-sm font-semibold">Google 자막 번역</h2>
      <p className="text-xs text-[var(--c-muted)]">
        이중 자막의 실시간 번역에 사용할 Google Cloud Translation API 키를 관리합니다.
      </p>
      {status ? (
        <TranslationSettings
          inline
          initial={status}
          close={() => {}}
          saved={(value) => {
            setStatus(value);
            notifyTranslatorSettingsChanged();
          }}
        />
      ) : (
        !error && <p role="status">번역 설정을 불러오는 중입니다…</p>
      )}
      {error && (
        <>
          <p role="alert">{error}</p>
          <Button onClick={() => setRevision((old) => old + 1)}>번역 설정 다시 확인</Button>
        </>
      )}
      <fieldset className="space-y-3 border-t border-[var(--c-border)] pt-3">
        <legend className="text-sm font-medium">플레이어 자막 표시</legend>
        <PlayerTranslationVisibility />
        <label className="flex items-center gap-2 text-sm">
          번역 언어
          <select
            aria-label="번역 대상 언어"
            value={layout.to}
            className="rounded border border-[var(--c-border)] bg-[var(--c-surface)] p-1.5"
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
        <p className="text-xs text-[var(--c-muted)]">
          표시 설정은 즉시 적용하고 기억합니다. 끄면 원문 자막을 유지하고 새 번역 요청을 중지합니다.
          API 키는 유지합니다. 브라우저 재생과 HongsPlayer에 함께 적용하며, 번역할 텍스트 자막 선택과
          Google 번역 허용이 필요합니다.
        </p>
      </fieldset>
    </section>
  );
}
