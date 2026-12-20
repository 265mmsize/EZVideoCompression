import { useEffect, useState, type ReactNode } from 'react';
import type { NativePlayerStatus } from '../../shared/types/domain';
import { call, subscribe } from '../api';
import { errorText } from '../stores/appStore';
import { Button } from '../components/ui';

export function NativePlayerControl({
  itemId,
  onOpen,
}: {
  itemId: string;
  onOpen: () => void;
}): ReactNode {
  const [status, setStatus] = useState<NativePlayerStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const off = subscribe('native:changed', (next) => {
      if (alive) setStatus(next);
    });
    void call('native:status')
      .then((next) => {
        if (alive) setStatus(next);
      })
      .catch((err: unknown) => {
        if (alive) setError(errorText(err));
      });
    return () => {
      alive = false;
      off();
    };
  }, []);
  const run = async (stop: boolean): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      if (!stop) onOpen();
      setStatus(stop ? await call('native:stop') : await call('native:open', { itemId }));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      aria-label="Pot-X 재생"
      className="rounded border border-[var(--c-border)] p-2 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={!status?.available || status.running || busy}
          onClick={() => void run(false)}
        >
          Pot-X로 재생 (무음)
        </Button>
        {status?.running && (
          <Button disabled={busy} onClick={() => void run(true)}>
            Pot-X 닫기
          </Button>
        )}
        <span className="text-[var(--c-muted)]">
          별도 창에서 재생 · 소리와 자막은 지원하지 않습니다
        </span>
      </div>
      {status?.running && (
        <p role="status">
          {!status.playing
            ? 'Pot-X에서 영상을 여는 중입니다.'
            : status.itemId === itemId
              ? '선택한 영상을 Pot-X에서 재생 중입니다.'
              : '다른 영상을 Pot-X에서 재생 중입니다.'}
        </p>
      )}
      {status && !status.available && <p className="mt-1 text-[var(--c-muted)]">{status.reason}</p>}
      {(error || status?.error) && (
        <p role="alert" className="mt-1 text-[var(--c-danger)]">
          Pot-X: {error ?? status?.error}
        </p>
      )}
    </section>
  );
}
