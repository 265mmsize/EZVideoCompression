import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { LibraryRoot } from '../../../shared/types/domain';
import type { NasConnection } from '../../../shared/nas';
import { call } from '../../api';
import { Button } from '../../components/ui';
import { useAppStore } from '../../hooks/useAppStore';
import { NasDialog } from '../nas/NasDialog';
import { nasErrorText } from '../nas/explorerModel';

export function LibrarySourcesDialog({
  initialRoots,
  changed,
  close,
  onNas,
}: {
  initialRoots: LibraryRoot[];
  changed: (rootId: string | null) => void;
  close: () => void;
  onNas: () => void;
}): ReactNode {
  const [roots, setRoots] = useState(initialRoots);
  const [connections, setConnections] = useState<NasConnection[]>([]);
  const [selected, setSelected] = useState('');
  const [recursive, setRecursive] = useState(true);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [removing, setRemoving] = useState<LibraryRoot | null>(null);
  const alive = useRef(false),
    pending = useRef(false);
  const { indexing } = useAppStore();
  const isAlive = (): boolean => alive.current;
  useEffect(() => {
    alive.current = true;
    void Promise.all([call('library:roots.list'), call('nas:list')])
      .then(([values, nas]) => {
        if (!alive.current) return;
        setRoots(values);
        setConnections(nas);
        setSelected(nas[0]?.id ?? '');
      })
      .catch((reason: unknown) => {
        if (alive.current) setError(nasErrorText(reason));
      })
      .finally(() => {
        if (alive.current) setLoading(false);
      });
    return () => {
      alive.current = false;
    };
  }, []);
  const run = async (
    action: () => Promise<{ rootId: string | null; message: string } | null>,
  ): Promise<void> => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const result = await action();
      if (!result || !isAlive()) return;
      const values = await call('library:roots.list');
      if (!isAlive()) return;
      setRoots(values);
      setRemoving(null);
      setStatus(result.message);
      changed(result.rootId);
    } catch (reason) {
      if (alive.current) setError(nasErrorText(reason));
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const disabled = loading || busy || indexing.running;
  return (
    <NasDialog
      title="영상 폴더 관리"
      onClose={() => {
        if (!busy) close();
      }}
    >
      <div className="library-sources">
        <section>
          <h3>영상 추가</h3>
          <p>PC 또는 등록된 NAS 폴더를 추가하면 컬렉션에 영상이 표시됩니다.</p>
          <label className="cinema-check">
            <input
              type="checkbox"
              checked={recursive}
              disabled={disabled}
              onChange={(event) => setRecursive(event.target.checked)}
            />
            PC 하위 폴더 포함
          </label>
          <Button
            variant="primary"
            disabled={disabled}
            onClick={() =>
              void run(async () => {
                const root = await call('library:roots.add', { includeSubfolders: recursive });
                return root
                  ? {
                      rootId: root.id,
                      message: 'PC 폴더를 추가했습니다. 영상 목록을 읽고 있습니다.',
                    }
                  : null;
              })
            }
          >
            PC 폴더 추가
          </Button>
          <div className="library-source-nas">
            <label>
              등록된 NAS
              <select
                aria-label="라이브러리에 추가할 NAS"
                value={selected}
                disabled={disabled}
                onChange={(event) => setSelected(event.target.value)}
              >
                <option value="">NAS 선택</option>
                {connections.map((nas) => (
                  <option key={nas.id} value={nas.id}>
                    {nas.name} — {nas.path}
                  </option>
                ))}
              </select>
            </label>
            <Button
              disabled={disabled || !selected}
              onClick={() =>
                void run(async () => {
                  const root = await call('cinema:nas.add', { id: selected });
                  return {
                    rootId: root.id,
                    message: 'NAS 폴더를 연결했습니다. 하위 폴더의 영상도 읽고 있습니다.',
                  };
                })
              }
            >
              NAS 폴더 추가
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                close();
                onNas();
              }}
            >
              NAS 등록·계정 관리
            </Button>
          </div>
        </section>
        <section aria-label="등록된 영상 폴더">
          <h3>
            보관 폴더 <span>{roots.length}개</span>
          </h3>
          {loading && <p role="status">보관 폴더를 확인하고 있습니다…</p>}
          {!loading && !roots.length && <p>위에서 영상 폴더를 추가하세요.</p>}
          <ul className="library-source-list">
            {roots.map((root) => (
              <li key={root.id}>
                <div>
                  <strong>{root.path.split(/[\\/]/).filter(Boolean).at(-1) ?? root.path}</strong>
                  <span title={root.path}>{root.path}</span>
                  <small>{root.includeSubfolders ? '하위 폴더 포함' : '이 폴더만'}</small>
                </div>
                <Button
                  disabled={disabled}
                  onClick={() =>
                    void run(async () => {
                      await call('library:roots.reindex', { id: root.id });
                      return { rootId: root.id, message: '새 영상을 확인하고 있습니다.' };
                    })
                  }
                >
                  새 영상 확인
                </Button>
                <Button disabled={disabled} onClick={() => setRemoving(root)}>
                  등록 해제
                </Button>
              </li>
            ))}
          </ul>
        </section>
        {removing && (
          <div className="library-source-confirm" role="group" aria-label="폴더 등록 해제 확인">
            <strong>이 폴더의 라이브러리 등록을 해제할까요?</strong>
            <p>{removing.path}</p>
            <p>원본 파일은 유지되며 이 폴더의 항목이 라이브러리 목록에서 제거됩니다.</p>
            <Button
              disabled={disabled}
              onClick={() =>
                void run(async () => {
                  await call('library:roots.remove', { id: removing.id });
                  return {
                    rootId: null,
                    message: '등록을 해제했습니다. 원본 파일은 유지했습니다.',
                  };
                })
              }
            >
              등록 해제 확인
            </Button>
            <Button disabled={busy} onClick={() => setRemoving(null)}>
              취소
            </Button>
          </div>
        )}
        {indexing.running && <p role="status">영상 읽는 중 · {indexing.processed}개 확인</p>}
        {status && <p role="status">{status}</p>}
        {error && (
          <p role="alert" className="cinema-error">
            {error}
          </p>
        )}
      </div>
    </NasDialog>
  );
}
