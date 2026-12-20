import { useEffect, useRef, useState, type ReactNode } from 'react';
import { call } from '../api';
import { Button } from '../components/ui';
import { NasLogin } from '../features/nas/NasLogin';
import { NasDialog } from '../features/nas/NasDialog';
import { NasExplorer } from '../features/nas/NasExplorer';
import { nasErrorText as errorText } from '../features/nas/explorerModel';
import type { NasConnection } from '../../shared/nas';
import type { NasWorkspaceSession } from '../features/nas/nasWorkspaceSession';
import '../features/nas/nasExplorer.css';

export function NasPage({
  onLibrary,
  session,
}: {
  onLibrary: () => void;
  session: NasWorkspaceSession;
}): ReactNode {
  const [connections, setConnections] = useState<NasConnection[]>([]),
    [selected, setSelected] = useState(session.selectedId),
    [manager, setManager] = useState(false),
    [error, setError] = useState('');
  const [name, setName] = useState('시놀로지 NAS'),
    [address, setAddress] = useState(''),
    [busy, setBusy] = useState(false),
    [status, setStatus] = useState('');
  const pending = useRef(false),
    alive = useRef(false);
  const connection = connections.find((value) => value.id === selected);
  useEffect(() => {
    alive.current = true;
    void call('nas:list')
      .then((values) => {
        if (alive.current) {
          setConnections(values);
          session.reconcile(values);
          setSelected(session.selectedId || (values[0]?.id ?? ''));
          setManager(values.length === 0);
        }
      })
      .catch((reason: unknown) => {
        if (alive.current) setError(errorText(reason));
      });
    return () => {
      alive.current = false;
    };
  }, [session]);
  useEffect(() => {
    session.select(selected);
  }, [selected, session]);
  const run = async (action: () => Promise<void>): Promise<void> => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (reason) {
      if (alive.current) setError(errorText(reason));
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  };
  return (
    <section className="nas-workspace" aria-label="NAS 연결">
      <header className="nas-page-heading">
        <div>
          <h1>내부망 NAS</h1>
          <p>공유 폴더의 파일을 탐색하고 정리합니다.</p>
        </div>
        <Button variant="secondary" onClick={onLibrary}>
          라이브러리 보기
        </Button>
      </header>
      <div className="nas-connection-bar">
        <label>
          등록된 NAS{' '}
          <select
            value={selected}
            disabled={busy}
            onChange={(event) => setSelected(event.target.value)}
          >
            <option value="">선택하세요</option>
            {connections.map((value) => (
              <option key={value.id} value={value.id}>
                {value.name} — {value.path}
              </option>
            ))}
          </select>
        </label>
        <Button onClick={() => setManager(true)}>NAS 관리</Button>
        <Button
          disabled={!connection || busy}
          onClick={() =>
            void run(async () => {
              if (connection) {
                await call('cinema:nas.add', { id: connection.id });
                localStorage.setItem('library-mode', 'cinema');
                onLibrary();
              }
            })
          }
        >
          컬렉션에 연결
        </Button>
      </div>
      {!manager && error && (
        <p role="alert" className="nas-error">
          {error}
        </p>
      )}
      {connection ? (
        <NasExplorer
          key={`${connection.id}:${connection.path}`}
          connection={connection}
          onLibrary={onLibrary}
          session={session}
        />
      ) : (
        <div className="nas-empty">
          <h2>NAS를 등록하세요</h2>
          <p>같은 네트워크의 SMB 공유 폴더를 연결할 수 있습니다.</p>
          <Button onClick={() => setManager(true)}>NAS 관리</Button>
        </div>
      )}
      {manager && (
        <NasDialog
          title="NAS 연결 관리"
          onClose={() => {
            if (!busy) setManager(false);
          }}
        >
          <div className="nas-manager-layout">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () => {
                  const saved = await call('nas:save', { name, path: address });
                  const values = await call('nas:list');
                  if (!alive.current) return;
                  setConnections(values);
                  setSelected(saved.id);
                  setStatus('등록되었습니다. 계정이 필요하면 로그인 정보를 저장하세요.');
                });
              }}
            >
              <h3>새 NAS 연결</h3>
              <label>
                연결 이름
                <input
                  required
                  value={name}
                  maxLength={80}
                  disabled={busy}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <label>
                공유 폴더 경로
                <input
                  required
                  value={address}
                  placeholder="\\\\192.168.1.10\\video"
                  maxLength={2048}
                  disabled={busy}
                  onChange={(event) => setAddress(event.target.value)}
                />
              </label>
              <Button type="submit" disabled={busy} variant="secondary">
                NAS 등록
              </Button>
              <p className="nas-hint">
                내부망 SMB 경로만 지원합니다. DSM에서 SMB와 공유 폴더 권한을 확인하세요.
              </p>
            </form>
            {connection && (
              <section>
                <h3>{connection.name}</h3>
                <p className="nas-hint break-all">{connection.path}</p>
                <NasLogin
                  key={selected}
                  connectionId={selected}
                  busy={busy}
                  run={run}
                  onStatus={setStatus}
                  onError={setError}
                  inputClass="nas-input"
                />
                <div className="nas-command-row">
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await call('nas:explorer', { id: selected });
                        setStatus('Windows 탐색기에서 인증한 뒤 다시 연결하세요.');
                      })
                    }
                  >
                    Windows에서 로그인
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await call('nas:remove', { id: selected });
                        const values = await call('nas:list');
                        if (!alive.current) return;
                        session.reconcile(values);
                        setConnections(values);
                        setSelected(values[0]?.id ?? '');
                        setStatus(
                          '연결 등록과 보관한 로그인 정보를 삭제했습니다. NAS 파일은 유지됩니다.',
                        );
                      })
                    }
                  >
                    등록 해제
                  </Button>
                </div>
              </section>
            )}
          </div>
          {status && (
            <p role="status" className="nas-hint">
              {status}
            </p>
          )}
          {error && (
            <p role="alert" className="nas-error">
              {error}
            </p>
          )}
        </NasDialog>
      )}
    </section>
  );
}
