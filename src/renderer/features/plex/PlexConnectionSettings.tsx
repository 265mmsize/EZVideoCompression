import { useEffect, useState, type ReactNode } from 'react';
import type { PlexStatus, PlexMapping } from '../../../shared/plex';
import type { NasConnection } from '../../../shared/nas';
import { call } from '../../api';
import { Button } from '../../components/ui';
import { nasErrorText } from '../nas/explorerModel';
import './plex.css';

export function PlexConnectionSettings(): ReactNode {
  const [status, setStatus] = useState<PlexStatus | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    void call('plex:status')
      .then((value) => {
        if (active) {
          setStatus(value);
          setError('');
        }
      })
      .catch((reason: unknown) => {
        if (active) setError(nasErrorText(reason));
      });
    return () => {
      active = false;
    };
  }, [revision]);
  return (
    <section
      aria-label="Plex 연결 설정"
      className="space-y-3 rounded-lg border border-[var(--c-border)] bg-[var(--c-surface)] p-4"
    >
      <h2 className="text-sm font-semibold">Plex 연결</h2>
      <p className="text-xs text-[var(--c-muted)]">
        내부망 서버와 NAS 재생 경로를 설정합니다. 작품 탐색과 재생은 라이브러리의 Plex에서
        이용하세요.
      </p>
      {status ? (
        <PlexSettingsForm initial={status} saved={setStatus} />
      ) : (
        !error && <p role="status">Plex 설정을 불러오는 중입니다…</p>
      )}
      {error && (
        <>
          <p role="alert">{error}</p>
          <Button onClick={() => setRevision((old) => old + 1)}>Plex 설정 다시 확인</Button>
        </>
      )}
    </section>
  );
}

function PlexSettingsForm({
  initial,
  saved,
}: {
  initial: PlexStatus;
  saved: (status: PlexStatus) => void;
}): ReactNode {
  const [enabled, setEnabled] = useState(initial.enabled),
    [serverUrl, setServerUrl] = useState(initial.serverUrl);
  const [token, setToken] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const [nas, setNas] = useState<NasConnection[]>([]),
    [nasLoading, setNasLoading] = useState(true);
  const [mappings, setMappings] = useState<PlexMapping[]>(
    initial.mappings.length ? initial.mappings : [{ serverPrefix: '', nasId: '' }],
  );
  useEffect(() => {
    let alive = true;
    void call('nas:list')
      .then((values) => {
        if (alive) setNas(values);
      })
      .catch((reason: unknown) => {
        if (alive) setError(nasErrorText(reason));
      })
      .finally(() => {
        if (alive) setNasLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);
  const update = (index: number, patch: Partial<PlexMapping>): void =>
    setMappings((old) => old.map((v, i) => (i === index ? { ...v, ...patch } : v)));
  return (
    <form
      className="plex-settings"
      onSubmit={(event) => {
        event.preventDefault();
        const populated = mappings.filter((v) => v.serverPrefix.trim() || v.nasId);
        if (enabled && populated.some((v) => !v.serverPrefix.trim() || !v.nasId)) {
          setError('Plex 폴더와 NAS를 모두 선택하거나 비어 있는 연결을 제거하세요.');
          return;
        }
        setBusy(true);
        setError('');
        setMessage('');
        void call('plex:configure', {
          enabled,
          ...(enabled
            ? {
                serverUrl: serverUrl.trim(),
                ...(token.trim() ? { token: token.trim() } : {}),
                mappings: populated,
              }
            : {}),
        })
          .then((value) => {
            saved(value);
            setToken('');
            setMessage(
              enabled
                ? 'Plex 연결 설정을 저장했습니다.'
                : 'Plex 연결을 해제하고 보관 토큰을 삭제했습니다.',
            );
          })
          .catch((reason: unknown) => setError(nasErrorText(reason)))
          .finally(() => setBusy(false));
      }}
    >
      <label className="cinema-check">
        <input
          type="checkbox"
          checked={enabled}
          disabled={busy}
          onChange={(event) => setEnabled(event.target.checked)}
        />
        내부망 Plex 연결 사용
      </label>
      <label>
        Plex 서버 주소
        <input
          aria-label="Plex 서버 주소"
          type="url"
          required={enabled}
          disabled={busy || !enabled}
          value={serverUrl}
          onChange={(event) => setServerUrl(event.target.value)}
          placeholder="http://192.168.1.10:32400"
          maxLength={2048}
        />
      </label>
      <label>
        X-Plex-Token
        <input
          aria-label="X-Plex-Token"
          type="password"
          autoComplete="off"
          disabled={busy || !enabled}
          value={token}
          onChange={(event) => setToken(event.target.value)}
          maxLength={16384}
          placeholder={
            initial.configured
              ? '보관 중 · 같은 서버는 빈칸으로 유지'
              : '서버에 접근할 수 있는 Plex 인증 토큰'
          }
        />
      </label>
      <p className="plex-note">
        Plex Media Server 1.41.9 이상과 내부 IPv4 주소를 사용하세요. 토큰은 Windows 암호화 저장소에
        보관합니다. 연결 사용을 끄고 저장하면 보관 토큰을 삭제합니다.
      </p>
      <fieldset disabled={busy || !enabled || nasLoading}>
        <legend>NAS 재생 경로 연결</legend>
        <p className="plex-note">
          Plex 서버 폴더를 이 앱에 등록한 NAS 공유와 연결하세요. 예: /volume1/video → NAS의 video
          공유. 연결 없이도 목록과 포스터를 볼 수 있습니다.
        </p>
        {mappings.map((mapping, index) => (
          <div className="plex-mapping" key={index}>
            <input
              aria-label={`Plex 서버 폴더 ${index + 1}`}
              value={mapping.serverPrefix}
              onChange={(event) => update(index, { serverPrefix: event.target.value })}
              placeholder="/volume1/video"
              maxLength={1024}
            />
            <select
              aria-label={`연결할 NAS ${index + 1}`}
              value={mapping.nasId}
              onChange={(event) => update(index, { nasId: event.target.value })}
            >
              <option value="">등록된 NAS 선택</option>
              {nas.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} — {v.path}
                </option>
              ))}
            </select>
            <Button
              type="button"
              onClick={() => setMappings((old) => old.filter((_, i) => i !== index))}
            >
              경로 제거
            </Button>
          </div>
        ))}
        <Button
          type="button"
          disabled={mappings.length >= 8}
          onClick={() => setMappings((old) => [...old, { serverPrefix: '', nasId: '' }])}
        >
          경로 연결 추가
        </Button>
        {!nasLoading && !nas.length && (
          <p className="plex-note">먼저 NAS 탭에서 공유 폴더를 등록하세요.</p>
        )}
      </fieldset>
      {message && <p role="status">{message}</p>}
      {error && (
        <p role="alert" className="cinema-error">
          {error}
        </p>
      )}
      <Button type="submit" variant="primary" disabled={busy}>
        Plex 연결 저장
      </Button>
    </form>
  );
}
