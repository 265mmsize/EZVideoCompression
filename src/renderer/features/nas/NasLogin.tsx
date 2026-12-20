import { useEffect, useRef, useState, type ReactNode } from 'react';
import { call } from '../../api';
import { Button } from '../../components/ui';
import { nasErrorText as errorText } from './explorerModel';
export function NasLogin({
  connectionId,
  busy,
  run,
  onStatus,
  onError,
  inputClass,
}: {
  connectionId: string;
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  onStatus: (message: string) => void;
  onError: (message: string) => void;
  inputClass: string;
}): ReactNode {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [credentialSaved, setCredentialSaved] = useState(false);
  const [credentialReady, setCredentialReady] = useState(false);
  const alive = useRef(false);
  useEffect(() => {
    let current = true;
    alive.current = true;
    if (connectionId)
      void call('nas:credentials.status', { id: connectionId })
        .then((value) => {
          if (current) {
            setUsername(value.username);
            setCredentialSaved(value.saved);
            setCredentialReady(true);
          }
        })
        .catch((reason: unknown) => {
          if (current) {
            setCredentialReady(true);
            onError(errorText(reason));
          }
        });
    return () => {
      current = false;
      alive.current = false;
    };
  }, [connectionId, onError]);
  return (
    <details className="border-t border-[var(--c-border)] pt-3" open>
      <summary className="cursor-pointer font-medium">NAS 로그인 정보</summary>
      <form
        className="mt-3 space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const saved = await call('nas:credentials.save', {
              id: connectionId,
              username,
              password,
            });
            if (!alive.current) return;
            setPassword('');
            setUsername(saved.username);
            setCredentialSaved(saved.saved);
            onStatus('로그인 정보를 암호화해 저장했습니다. 연결 / 새로고침을 누르세요.');
          });
        }}
      >
        <p className="text-xs text-[var(--c-muted)]">
          {credentialSaved
            ? '로그인 정보 저장됨 · 비밀번호는 표시하지 않습니다.'
            : 'NAS 공유 폴더에 접근할 계정을 입력하세요.'}
        </p>
        <label className="grid gap-1.5 text-xs">
          NAS 아이디
          <input
            className={inputClass}
            autoComplete="off"
            value={username}
            maxLength={256}
            required
            disabled={busy || !credentialReady}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label className="grid gap-1.5 text-xs">
          NAS 비밀번호
          <input
            type="password"
            required
            className={inputClass}
            autoComplete="new-password"
            value={password}
            maxLength={1024}
            disabled={busy || !credentialReady}
            placeholder={credentialSaved ? '변경할 비밀번호를 입력하세요' : ''}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <Button
          type="submit"
          variant="secondary"
          disabled={busy || !credentialReady || !username.trim()}
          className="w-full justify-center"
        >
          로그인 정보 저장
        </Button>
        {credentialSaved && (
          <Button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await call('nas:credentials.remove', { id: connectionId });
                if (!alive.current) return;
                setPassword('');
                setUsername('');
                setCredentialSaved(false);
                onStatus(
                  '앱에 저장한 로그인 정보를 삭제했습니다. 기존 Windows SMB 연결은 유지됩니다.',
                );
              })
            }
          >
            저장한 로그인 삭제
          </Button>
        )}
      </form>
    </details>
  );
}
