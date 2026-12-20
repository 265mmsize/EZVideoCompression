import { useEffect, useState, type ReactNode } from 'react';
import type { AuthStatus } from '../../../shared/auth';
import { call, subscribe } from '../../api';
import { App } from '../../App';
import { Button } from '../../components/ui';
import { Icon } from '../../design-system/Icon';
import { AppShell } from '../../app/AppShell';
import { WORKSPACES, type WorkspaceId } from '../../app/workspaces';
import { errorText } from '../../stores/appStore';

export function AuthGate(): ReactNode {
  const [state, setState] = useState<AuthStatus | null>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    void call('auth:status')
      .then((value) => {
        if (alive) setState(value);
      })
      .catch((reason: unknown) => {
        if (alive) setError(errorText(reason));
      });
    const off = subscribe('auth:changed', (value) => {
      if (!alive) return;
      setState((old) => (old?.view === value.view ? value : old));
    });
    return () => {
      alive = false;
      off();
    };
  }, []);
  const lock = async (): Promise<void> => {
    await call('auth:lock');
  };
  if (state?.view === 'workspace') return <App lockEnabled={state.enabled} onLock={lock} />;
  if (state?.view === 'cover') return <CoverWorkspace onLock={lock} />;
  return (
    <div className="auth-screen">
      <div className="auth-brand">
        <Icon name="player" size={28} />
        <strong>VideoSlim</strong>
      </div>
      <form
        className="auth-card"
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          setError('');
          void call('auth:unlock', { password })
            .then(() => {
              setPassword('');
            })
            .catch((reason: unknown) => {
              setError(errorText(reason));
              setBusy(false);
            });
        }}
      >
        <h1>앱 잠금 해제</h1>
        <p>계속하려면 비밀번호를 입력하세요.</p>
        <label>
          비밀번호
          <input
            type="password"
            aria-label="잠금 비밀번호"
            autoComplete="current-password"
            value={password}
            maxLength={256}
            required
            disabled={busy || !state}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        {error && (
          <p role="alert" className="text-[var(--c-danger)]">
            {error}
          </p>
        )}
        <Button variant="primary" type="submit" disabled={busy || !state}>
          {busy ? '여는 중…' : '잠금 해제'}
        </Button>
        {!state && !error && <p role="status">잠금 상태를 확인하고 있습니다…</p>}
        {!state && error && <Button onClick={() => location.reload()}>다시 불러오기</Button>}
      </form>
    </div>
  );
}

function CoverWorkspace({ onLock }: { onLock: () => Promise<void> }): ReactNode {
  const [active, setActive] = useState<WorkspaceId>('library');
  const [collapsed, setCollapsed] = useState(false);
  const [message, setMessage] = useState('등록된 항목이 없습니다.');
  return (
    <AppShell
      active={active}
      collapsed={collapsed}
      navigating={false}
      onNavigate={(id) => {
        setActive(id);
        setMessage('등록된 항목이 없습니다.');
      }}
      onToggle={() => setCollapsed((old) => !old)}
      onLock={() => {
        void onLock().catch(() => setMessage('잠시 후 다시 시도하세요.'));
      }}
      statusOverride={{ toolLabel: '로컬 작업 공간', activityLabel: '대기 중' }}
    >
      <div className="p-7">
        <h1 className="text-xl font-semibold">{WORKSPACES[active].title}</h1>
        <p className="mt-2 text-sm text-[var(--c-muted)]">{WORKSPACES[active].description}</p>
        <div className="player-stage mt-6">
          <Icon name={WORKSPACES[active].icon} size={32} />
          <h2 className="mt-5">{message}</h2>
          <Button variant="secondary" onClick={() => setMessage('등록된 항목이 없습니다.')}>
            새로고침
          </Button>
        </div>
      </div>
    </AppShell>
  );
}
