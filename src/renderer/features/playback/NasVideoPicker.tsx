import type { AudioEditorSource } from '../../../shared/audioEditor';
import { isMusicFile, type MusicTrack } from '../../../shared/music';
import { BrowserNavigation, BrowserTools, BrowserFileList } from '../browser/FileBrowser';
import { useBrowserState } from '../browser/BrowserSessionContext';
import { useBrowserLocation, useBrowserAddress } from '../browser/useBrowserLocation';
import { NasFolderTree } from '../nas/NasFolderTree';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { NasConnection, NasEntry } from '../../../shared/nas';
import type { PlayerStatus } from '../../../shared/types/domain';
import { call } from '../../api';
import { Button } from '../../components/ui';
import { NasDialog } from '../nas/NasDialog';
import { NasLogin } from '../nas/NasLogin';
import { nasErrorText } from '../nas/explorerModel';
import '../nas/nasExplorer.css';

export interface NasVideoLocation {
  id: string;
  relativePath: string;
}
export function NasVideoPicker({
  onAudioEdit,
  onMusic,
  onMusicAdded,
  initial,
  onLocation,
  onStart,
  onPlayed,
  onClose,
}: {
  onAudioEdit?: (source: AudioEditorSource) => void;
  onMusic?: (tracks: MusicTrack[]) => void;
  onMusicAdded?: (result: { tracks: MusicTrack[]; added: number }) => void;
  initial: NasVideoLocation;
  onLocation: (location: NasVideoLocation) => void;
  onStart: () => void;
  onPlayed: (status: PlayerStatus) => void;
  onClose: () => void;
}): ReactNode {
  const editing = !!onAudioEdit;
  const music = !!onMusic;
  const scope = editing ? 'audio-editor:nas' : music ? 'music:nas' : 'player:nas';
  const [connections, setConnections] = useState<NasConnection[]>([]);
  const navigation = useBrowserLocation(`${scope}:location`, initial);
  const { location, navigate: setLocation } = navigation;
  const [sort, setSort] = useBrowserState(`${scope}:sort`, 'name:asc');
  const [view, setView] = useBrowserState<'grid' | 'list'>(`${scope}:view`, 'list');
  const [selected, setSelected] = useBrowserState(`${scope}:selected`, '');
  const [folderAddress, setFolderAddress] = useBrowserAddress(location.relativePath);
  const [offset, setOffset] = useBrowserState(`${scope}:offset`, 0),
    [previous, setPrevious] = useBrowserState<number[]>(`${scope}:previous`, []);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    listing: {
      entries: Array<Omit<NasEntry, 'kind'> & { kind: string }>;
      nextOffset: number | null;
    } | null;
    error: string;
  }>();
  const [search, setSearch] = useBrowserState(`${scope}:search`, ''),
    [busy, setBusy] = useState(false);
  const [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const [name, setName] = useState('시놀로지 NAS'),
    [address, setAddress] = useState('');
  const [ready, setReady] = useState(false);
  const initialId = useRef(location.id);
  const alive = useRef(true),
    pending = useRef(false);
  useEffect(() => {
    alive.current = true;
    void call('nas:list')
      .then((values) => {
        if (!alive.current) return;
        setConnections(values);
        if (!values.some((v) => v.id === initialId.current))
          setLocation({ id: values[0]?.id ?? '', relativePath: '' });
        setReady(true);
      })
      .catch((reason: unknown) => {
        if (alive.current) {
          setError(nasErrorText(reason));
          setReady(true);
        }
      });
    return () => {
      alive.current = false;
      if (music && pending.current) void call('music:cancel').catch(() => {});
      if (editing && pending.current) void call('audioEdit:cancel').catch(() => {});
    };
  }, [setLocation, music, editing]);
  const key = JSON.stringify([location.id, location.relativePath, offset, revision]);
  useEffect(() => {
    if (!ready || !location.id) return;
    let active = true;
    void (
      music || editing
        ? call('nas:directory', { ...location, offset, foldersOnly: false })
        : call('nas:browse', { ...location, offset })
    )
      .then((listing) => {
        if (active) setResult({ key, listing, error: '' });
      })
      .catch((reason: unknown) => {
        if (active) setResult({ key, listing: null, error: nasErrorText(reason) });
      });
    return () => {
      active = false;
    };
  }, [ready, location, offset, revision, key, music, editing]);
  const current = result?.key === key ? result : undefined;
  const loading = !ready || (!!location.id && !current);
  const listing = current?.listing;
  const navigate = (value: NasVideoLocation): void => {
    setLocation(value);
    onLocation(value);
    setOffset(0);
    setPrevious([]);
    setSearch('');
    setSelected('');
    setError('');
  };
  const run = async (action: () => Promise<void>): Promise<void> => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await action();
    } catch (reason) {
      if (alive.current) setError(nasErrorText(reason));
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const parent = location.relativePath.split('\\').slice(0, -1).join('\\');
  const entries =
    listing?.entries
      .filter(
        (v) =>
          (v.kind === 'folder' ||
            (editing
              ? isMusicFile(v.name) || v.kind === 'video'
              : music
                ? isMusicFile(v.name)
                : v.kind === 'video')) &&
          v.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
      )
      .sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
        return (
          a.name.localeCompare(b.name, 'ko', { numeric: true }) * (sort === 'name:desc' ? -1 : 1)
        );
      }) ?? [];
  const openFile = async (relativePath: string): Promise<void> => {
    onStart();
    if (onAudioEdit) {
      const source = await call('audioEdit:nas.open', { id: location.id, relativePath });
      if (alive.current) {
        pending.current = false;
        onAudioEdit(source);
      }
    } else if (onMusic) {
      const values = await call('music:nas', { id: location.id, relativePath });
      if (alive.current) onMusic(values);
    } else {
      const status = await call('nas:play', { id: location.id, relativePath });
      if (alive.current) onPlayed(status);
    }
  };
  return (
    <NasDialog
      title={editing ? 'NAS에서 오디오 열기' : music ? 'NAS에서 음악 열기' : 'NAS에서 영상 열기'}
      onClose={() => {
        if (!pending.current) onClose();
      }}
    >
      <div
        data-file-browser
        className="space-y-4"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !pending.current) {
            event.preventDefault();
            onClose();
          }
        }}
      >
        <p className="text-sm text-[var(--c-muted)]">
          {editing
            ? '오디오나 영상 파일을 선택하면 편집기에 오디오 트랙을 엽니다.'
            : music
              ? '등록된 NAS에서 음악을 선택하면 앱의 음악 재생 목록으로 엽니다.'
              : '등록된 내부망 NAS에서 영상을 선택하면 전용 재생 창으로 열립니다.'}{' '}
          저장된 로그인 정보를 함께 사용합니다.
        </p>
        <label className="grid gap-2 text-sm">
          연결할 NAS
          <select
            aria-label="플레이어 NAS 선택"
            disabled={busy || !ready}
            value={location.id}
            onChange={(event) => navigate({ id: event.target.value, relativePath: '' })}
          >
            <option value="">NAS 선택</option>
            {connections.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name} · {v.path}
              </option>
            ))}
          </select>
        </label>
        <details open={ready && !connections.length}>
          <summary>NAS 추가</summary>
          <form
            className="mt-3 grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                const saved = await call('nas:save', { name, path: address });
                if (!alive.current) return;
                setConnections((old) => [...old.filter((v) => v.id !== saved.id), saved]);
                navigate({ id: saved.id, relativePath: '' });
                setAddress('');
                setMessage('NAS를 등록했습니다. 계정이 필요하면 로그인 정보를 저장하세요.');
              });
            }}
          >
            <label className="grid gap-1 text-sm">
              연결 이름
              <input
                aria-label="플레이어 NAS 연결 이름"
                value={name}
                maxLength={80}
                required
                disabled={busy}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="grid gap-1 text-sm">
              공유 폴더 경로
              <input
                aria-label="플레이어 NAS 공유 경로"
                value={address}
                placeholder={'\\\\192.168.1.200\\video'}
                maxLength={1024}
                required
                disabled={busy}
                onChange={(event) => setAddress(event.target.value)}
              />
            </label>
            <Button type="submit" disabled={busy}>
              NAS 등록
            </Button>
          </form>
        </details>
        {location.id && (
          <>
            <details>
              <summary>계정 설정</summary>
              <NasLogin
                key={location.id}
                connectionId={location.id}
                busy={busy}
                run={run}
                onStatus={setMessage}
                onError={setError}
                inputClass="w-full"
              />
            </details>
            <div className="file-browser-layout">
              <aside className="file-browser-tree">
                <NasFolderTree
                  id={location.id}
                  name={connections.find((value) => value.id === location.id)?.name ?? 'NAS'}
                  current={location.relativePath}
                  disabled={busy}
                  onSelect={(relativePath) => navigate({ id: location.id, relativePath })}
                />
              </aside>
              <div className="file-browser-pane">
                <BrowserNavigation
                  address={folderAddress}
                  onAddress={setFolderAddress}
                  onGo={() => navigate({ id: location.id, relativePath: folderAddress })}
                  label="NAS 주소"
                  disabled={busy}
                  back={
                    navigation.back
                      ? () => {
                          setOffset(0);
                          setPrevious([]);
                          setSelected('');
                          navigation.back?.();
                        }
                      : undefined
                  }
                  forward={
                    navigation.forward
                      ? () => {
                          setOffset(0);
                          setPrevious([]);
                          setSelected('');
                          navigation.forward?.();
                        }
                      : undefined
                  }
                  up={
                    location.relativePath
                      ? () => navigate({ id: location.id, relativePath: parent })
                      : undefined
                  }
                  refresh={() => {
                    setRevision((old) => old + 1);
                    setError('');
                  }}
                  refreshLabel="연결 / 새로고침"
                />
                <p className="text-sm" aria-label="현재 NAS 폴더">
                  {location.relativePath || '공유 루트'}
                </p>
                <BrowserTools
                  search={search}
                  onSearch={setSearch}
                  searchLabel={music ? 'NAS 음악 목록 검색' : 'NAS 영상 목록 검색'}
                  sort={sort}
                  onSort={setSort}
                  sortOptions={[
                    { value: 'name:asc', label: '이름 ↑' },
                    { value: 'name:desc', label: '이름 ↓' },
                  ]}
                  view={view}
                  onView={setView}
                />
                {loading ? (
                  <p role="status">NAS 폴더를 여는 중…</p>
                ) : (
                  <BrowserFileList
                    label={music ? 'NAS에서 선택할 음악' : 'NAS에서 선택할 영상'}
                    items={entries.map((entry) => ({
                      id: entry.relativePath,
                      name: entry.name,
                      folder: entry.kind === 'folder',
                      disabled: busy,
                      label: (entry.kind === 'folder' ? '폴더 · ' : '재생 · ') + entry.name,
                    }))}
                    selected={selected}
                    onSelect={setSelected}
                    view={view}
                    onActivate={(path) => {
                      const entry = entries.find((item) => item.relativePath === path);
                      if (!entry || busy) return;
                      if (entry.kind === 'folder') {
                        navigate({ id: location.id, relativePath: path });
                        return;
                      }
                      void run(() => openFile(path));
                    }}
                  />
                )}
                <div className="file-browser-pager">
                  {onMusicAdded && (
                    <Button
                      disabled={busy || loading}
                      onClick={() =>
                        void run(async () => {
                          const selectedFolder = entries.find(
                            (entry) => entry.relativePath === selected && entry.kind === 'folder',
                          );
                          const result = await call('music:nasFolder', {
                            id: location.id,
                            relativePath: selectedFolder?.relativePath ?? location.relativePath,
                          });
                          if (alive.current) onMusicAdded(result);
                        })
                      }
                    >
                      폴더 전체 추가 · 하위 폴더 포함
                    </Button>
                  )}
                  {music && busy && (
                    <Button onClick={() => void call('music:cancel')}>폴더 추가 취소</Button>
                  )}
                  <Button
                    disabled={
                      busy ||
                      loading ||
                      !entries.some(
                        (entry) => entry.relativePath === selected && entry.kind !== 'folder',
                      )
                    }
                    onClick={() => void run(() => openFile(selected))}
                  >
                    {editing ? '편집할 파일 열기' : music ? '선택한 음악 열기' : '선택한 영상 재생'}
                  </Button>
                  <Button
                    disabled={busy || loading || !previous.length}
                    onClick={() => {
                      setOffset(previous.at(-1) ?? 0);
                      setPrevious((old) => old.slice(0, -1));
                    }}
                  >
                    이전 목록
                  </Button>
                  <Button
                    disabled={busy || loading || listing?.nextOffset == null}
                    onClick={() => {
                      if (listing?.nextOffset != null) {
                        setPrevious((old) => [...old, offset]);
                        setOffset(listing.nextOffset);
                      }
                    }}
                  >
                    다음 목록
                  </Button>
                </div>
              </div>
            </div>
          </>
        )}
        {message && <p role="status">{message}</p>}
        {(error || current?.error) && (
          <p role="alert" className="text-sm text-[var(--c-error)]">
            {error || current?.error}
          </p>
        )}
      </div>
    </NasDialog>
  );
}
