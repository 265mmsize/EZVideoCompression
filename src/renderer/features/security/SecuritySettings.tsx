import { useEffect, useState, type ReactNode } from 'react';
import { call } from '../../api';
import { Button } from '../../components/ui';
import { errorText } from '../../stores/appStore';

export function SecuritySettings(): ReactNode {
  const [enabled, setEnabled] = useState(false);
  const [current, setCurrent] = useState('');
  const [primary, setPrimary] = useState('');
  const [primaryConfirm, setPrimaryConfirm] = useState('');
  const [cover, setCover] = useState('');
  const [coverConfirm, setCoverConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    void call('auth:status')
      .then((state) => setEnabled(state.enabled))
      .catch((reason: unknown) => setError(errorText(reason)));
  }, []);
  const clear = (): void => {
    setCurrent('');
    setPrimary('');
    setPrimaryConfirm('');
    setCover('');
    setCoverConfirm('');
  };
  const inputClass = 'rounded border border-[var(--c-border)] bg-[var(--c-surface)] p-2';
  return (
    <section
      aria-label="앱 비밀번호"
      className="space-y-4 rounded-lg border border-[var(--c-border)] bg-[var(--c-surface)] p-5"
    >
      <div>
        <h2 className="font-semibold">앱 비밀번호</h2>
        <p className="mt-1 text-xs text-[var(--c-muted)]">
          일반 비밀번호는 실제 작업 공간을, 가짜 비밀번호는 실제 데이터가 없는 빈 작업 공간을
          엽니다.
        </p>
      </div>
      <p className="text-sm">{enabled ? '비밀번호 잠금 사용 중' : '비밀번호 잠금 꺼짐'}</p>
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          setError('');
          setMessage('');
          if (primary !== primaryConfirm || cover !== coverConfirm) {
            setError('비밀번호와 확인 값이 일치하지 않습니다.');
            return;
          }
          if (primary === cover) {
            setError('일반 비밀번호와 가짜 비밀번호는 달라야 합니다.');
            return;
          }
          setBusy(true);
          void call('auth:configure', {
            currentPassword: current,
            primaryPassword: primary,
            coverPassword: cover,
          })
            .then((state) => {
              setEnabled(state.enabled);
              clear();
              setMessage('비밀번호를 저장했습니다. 다음 실행부터 잠금 화면이 열립니다.');
            })
            .catch((reason: unknown) => setError(errorText(reason)))
            .finally(() => setBusy(false));
        }}
      >
        {enabled && (
          <label className="grid gap-1 text-sm">
            현재 비밀번호
            <input
              className={inputClass}
              type="password"
              autoComplete="current-password"
              value={current}
              maxLength={256}
              required
              disabled={busy}
              onChange={(event) => setCurrent(event.target.value)}
            />
          </label>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">
            일반 비밀번호
            <input
              className={inputClass}
              type="password"
              autoComplete="new-password"
              value={primary}
              minLength={8}
              maxLength={256}
              required
              disabled={busy}
              onChange={(event) => setPrimary(event.target.value)}
            />
          </label>
          <label className="grid gap-1 text-sm">
            일반 비밀번호 확인
            <input
              className={inputClass}
              type="password"
              autoComplete="new-password"
              value={primaryConfirm}
              minLength={8}
              maxLength={256}
              required
              disabled={busy}
              onChange={(event) => setPrimaryConfirm(event.target.value)}
            />
          </label>
          <label className="grid gap-1 text-sm">
            가짜 비밀번호
            <input
              className={inputClass}
              type="password"
              autoComplete="new-password"
              value={cover}
              minLength={8}
              maxLength={256}
              required
              disabled={busy}
              onChange={(event) => setCover(event.target.value)}
            />
          </label>
          <label className="grid gap-1 text-sm">
            가짜 비밀번호 확인
            <input
              className={inputClass}
              type="password"
              autoComplete="new-password"
              value={coverConfirm}
              minLength={8}
              maxLength={256}
              required
              disabled={busy}
              onChange={(event) => setCoverConfirm(event.target.value)}
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="secondary" disabled={busy}>
            비밀번호 저장
          </Button>
          {enabled && (
            <Button
              disabled={busy || !current}
              onClick={() => {
                setBusy(true);
                setError('');
                setMessage('');
                void call('auth:disable', { currentPassword: current })
                  .then(() => {
                    setEnabled(false);
                    clear();
                    setMessage('비밀번호 잠금을 해제했습니다.');
                  })
                  .catch((reason: unknown) => setError(errorText(reason)))
                  .finally(() => setBusy(false));
              }}
            >
              비밀번호 잠금 끄기
            </Button>
          )}
        </div>
      </form>
      <p className="text-xs text-[var(--c-muted)]">
        8~256자 · 서로 다른 비밀번호를 사용하세요. 이 기능은 앱 화면과 접근을 잠그며 원본
        파일·데이터베이스를 암호화하지 않습니다. 비밀번호 분실 시 앱 안에서 복구할 수 없습니다.
      </p>
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-[var(--c-danger)]">
          {error}
        </p>
      )}
    </section>
  );
}
