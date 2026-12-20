import { MusicVisualizer } from './MusicVisualizer';
import { NasVideoPicker } from '../playback/NasVideoPicker';
import { SoundEffectsSettings } from '../audio/SoundEffectsSettings';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { call } from '../../api';
import { Button } from '../../components/ui';
import { errorText } from '../../stores/appStore';
import { AudioGraph } from '../../library/audioGraph';
import { EQ_FREQS, EQ_PRESETS } from '../../library/audioFx';
import { formatBytes, formatDuration } from '../../format';
import { useBrowserState } from '../browser/BrowserSessionContext';
import type { MusicTrack } from '../../../shared/music';

export function MusicPlayer(): ReactNode {
  const [tracks, setTracks] = useBrowserState<MusicTrack[]>('music:tracks', []);
  const [selected, setSelected] = useBrowserState('music:selected', '');
  const [gains, setGains] = useBrowserState<number[]>(
    'music:eq',
    EQ_FREQS.map(() => 0),
  );
  const [rate, setRate] = useBrowserState('music:rate', 1);
  const [repeat, setRepeat] = useBrowserState<'off' | 'one' | 'all'>('music:repeat', 'off');
  const [shuffle, setShuffle] = useBrowserState('music:shuffle', false);
  const [addingFolder, setAddingFolder] = useState(false);
  const [folderMessage, setFolderMessage] = useState('');
  const [nasOpen, setNasOpen] = useState(false);
  const [nasLocation, setNasLocation] = useBrowserState('music:nas:initial', {
    id: '',
    relativePath: '',
  });
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [level, setLevel] = useState(0),
    [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setLevel(graph.current?.level() ?? 0), 120);
    return () => clearInterval(timer);
  }, [playing]);
  const [position, setPosition] = useState(0),
    [duration, setDuration] = useState(0);
  const [a, setA] = useState<number | null>(null),
    [b, setB] = useState<number | null>(null);
  const audio = useRef<HTMLAudioElement>(null),
    graph = useRef<AudioGraph | null>(null);
  const folderPending = useRef(false);
  const pendingPlay = useRef(false),
    alive = useRef(false);
  const index = Math.max(
    0,
    tracks.findIndex((track) => track.id === selected),
  );
  const active = tracks[index];
  useEffect(() => {
    alive.current = true;
    const element = audio.current;
    return () => {
      alive.current = false;
      if (folderPending.current) void call('music:cancel').catch(() => {});
      element?.pause();
      element?.removeAttribute('src');
      element?.load();
      graph.current?.dispose();
      graph.current = null;
    };
  }, []);
  const play = (): void => {
    const element = audio.current;
    if (!element || !active) return;
    graph.current ??= new AudioGraph(element);
    if (graph.current.ensure()) {
      graph.current.setGains(gains);
      graph.current.resume();
    }
    element.playbackRate = rate;
    void element.play().catch((reason: unknown) => {
      if (alive.current) setError(errorText(reason));
    });
  };
  const choose = (id: string, start: boolean): void => {
    setError('');
    setA(null);
    setB(null);
    pendingPlay.current = start;
    if (active?.id === id) {
      if (start) play();
      return;
    }
    audio.current?.pause();
    setSelected(id);
  };
  const step = (direction: 1 | -1, ended = false): void => {
    if (!tracks.length) return;
    let next =
      shuffle && tracks.length > 1
        ? (index + 1 + Math.floor(Math.random() * (tracks.length - 1))) % tracks.length
        : index + direction;
    if (next >= tracks.length) {
      if (repeat === 'all') next = 0;
      else if (ended) {
        audio.current?.pause();
        return;
      } else next = 0;
    }
    if (next < 0) next = tracks.length - 1;
    const track = tracks[next];
    if (track) choose(track.id, true);
  };
  const pick = async (): Promise<void> => {
    audio.current?.pause();
    setBusy(true);
    setError('');
    try {
      const values = await call('music:pick');
      if (alive.current && values) {
        setTracks(values);
        setSelected(values[0]?.id ?? '');
        pendingPlay.current = false;
        setA(null);
        setB(null);
      }
    } catch (reason) {
      if (alive.current) setError(errorText(reason));
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const addedFolder = (result: { tracks: MusicTrack[]; added: number }): void => {
    setTracks(result.tracks);
    if (!active) setSelected(result.tracks[0]?.id ?? '');
    setFolderMessage(
      result.added
        ? String(result.added) + '곡을 재생 목록에 추가했습니다.'
        : '추가할 새 음악 파일이 없습니다.',
    );
  };
  const addFolder = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setAddingFolder(true);
    folderPending.current = true;
    setError('');
    setFolderMessage('하위 폴더의 음악을 찾는 중…');
    try {
      const result = await call('music:folder');
      if (alive.current && result) addedFolder(result);
      else if (alive.current) setFolderMessage('');
    } catch (reason) {
      if (alive.current) {
        setError(errorText(reason));
        setFolderMessage('');
      }
    } finally {
      folderPending.current = false;
      if (alive.current) {
        setBusy(false);
        setAddingFolder(false);
      }
    }
  };
  const equalize = (values: number[]): void => {
    setGains(values);
    graph.current?.setGains(values);
  };

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5 p-5 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-xl font-semibold">음악 파일</h1>
        <Button variant="primary" disabled={busy} onClick={() => void pick()}>
          {busy ? '불러오는 중…' : '음악 파일 열기'}
        </Button>
        <Button disabled={busy} onClick={() => void addFolder()}>
          폴더 추가 · 하위 폴더 포함
        </Button>
        {addingFolder && <Button onClick={() => void call('music:cancel')}>폴더 추가 취소</Button>}
        <Button disabled={busy} onClick={() => setNasOpen(true)}>
          NAS에서 음악 열기
        </Button>
        <Button
          disabled={!active || busy}
          onClick={() => {
            if (!active) return;
            audio.current?.pause();
            setBusy(true);
            void call('music:native', { id: active.id })
              .catch((reason: unknown) => {
                if (alive.current) setError(errorText(reason));
              })
              .finally(() => {
                if (alive.current) setBusy(false);
              });
          }}
        >
          전용 엔진으로 열기
        </Button>
      </div>
      <p className="text-xs text-[var(--c-muted)]">
        음악 파일은 읽기만 합니다. 기본 재생은 앱 안에서, 지원하지 않는 코덱은 HongsPlayer 전용
        창으로 열 수 있습니다. 폴더 추가는 하위 폴더까지 탐색하며 목록은 최대 5,000곡입니다. 기존
        곡은 유지합니다.
      </p>
      {folderMessage && <p role="status">{folderMessage}</p>}
      {nasOpen && (
        <NasVideoPicker
          initial={nasLocation}
          onLocation={setNasLocation}
          onStart={() => {}}
          onPlayed={() => {}}
          onClose={() => setNasOpen(false)}
          onMusicAdded={(result) => {
            addedFolder(result);
            setNasOpen(false);
          }}
          onMusic={(values) => {
            audio.current?.pause();
            pendingPlay.current = false;
            setTracks(values);
            setSelected(values[0]?.id ?? '');
            setA(null);
            setB(null);
            setError('');
            setNasOpen(false);
          }}
        />
      )}
      {error && (
        <p role="alert" className="text-[var(--c-danger)]">
          {error}
        </p>
      )}
      <section
        className="space-y-3 rounded-lg border border-[var(--c-border)] bg-[var(--c-surface)] p-5"
        aria-label="음악 재생"
      >
        <h2 className="font-semibold">{active?.name ?? '선택한 음악이 없습니다.'}</h2>
        {active && (
          <p className="text-xs text-[var(--c-muted)]">
            {active.format} · {formatBytes(active.size)} · {formatDuration(position)} /{' '}
            {formatDuration(duration)}
          </p>
        )}
        <audio
          crossOrigin="anonymous"
          ref={audio}
          src={active?.url}
          controls
          className="w-full"
          aria-label="음악 재생 컨트롤"
          onPause={() => setPlaying(false)}
          onPlay={() => {
            setPlaying(true);
            const element = audio.current;
            if (!element) return;
            graph.current ??= new AudioGraph(element);
            if (graph.current.ensure()) {
              graph.current.setGains(gains);
              graph.current.resume();
            }
          }}
          onLoadedMetadata={() => {
            const element = audio.current;
            if (!element) return;
            setDuration(Number.isFinite(element.duration) ? element.duration : 0);
            element.playbackRate = rate;
            setPosition(0);
            if (pendingPlay.current) {
              pendingPlay.current = false;
              play();
            }
          }}
          onTimeUpdate={() => {
            const element = audio.current;
            if (!element) return;
            if (a !== null && b !== null && element.currentTime >= b) element.currentTime = a;
            setPosition(element.currentTime);
          }}
          onEnded={() => {
            if (repeat === 'one') {
              if (audio.current) audio.current.currentTime = 0;
              play();
            } else step(1, true);
          }}
          onError={() => {
            if (active)
              setError('이 파일을 앱 안에서 재생하지 못했습니다. 전용 엔진으로 열기를 이용하세요.');
          }}
        />
        <meter aria-label="음악 출력 레벨" min={0} max={1} value={level} className="w-full" />
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={!tracks.length} aria-label="이전 음악" onClick={() => step(-1)}>
            이전
          </Button>
          <Button disabled={!active} onClick={play}>
            재생
          </Button>
          <Button disabled={!active} onClick={() => audio.current?.pause()}>
            일시정지
          </Button>
          <Button disabled={!tracks.length} aria-label="다음 음악" onClick={() => step(1)}>
            다음
          </Button>
          <label>
            배속{' '}
            <select
              aria-label="음악 재생 속도"
              value={rate}
              onChange={(event) => {
                const value = Number(event.target.value);
                setRate(value);
                if (audio.current) audio.current.playbackRate = value;
              }}
            >
              {[0.5, 0.75, 1, 1.25, 1.5, 2].map((value) => (
                <option key={value} value={value}>
                  {value}×
                </option>
              ))}
            </select>
          </label>
          <label>
            반복{' '}
            <select
              aria-label="음악 반복"
              value={repeat}
              onChange={(event) => setRepeat(event.target.value as 'off' | 'one' | 'all')}
            >
              <option value="off">끄기</option>
              <option value="one">한 곡</option>
              <option value="all">전체</option>
            </select>
          </label>
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={shuffle}
              onChange={(event) => setShuffle(event.target.checked)}
            />
            무작위 재생
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Button
            disabled={!active}
            onClick={() => {
              setA(audio.current?.currentTime ?? 0);
              setB(null);
            }}
          >
            구간 시작 A
          </Button>
          <Button
            disabled={a === null}
            onClick={() => {
              const value = audio.current?.currentTime ?? 0;
              if (a !== null && value > a) setB(value);
              else setError('종료 지점은 시작 지점보다 뒤에 지정하세요.');
            }}
          >
            구간 종료 B
          </Button>
          <Button
            disabled={a === null}
            onClick={() => {
              setA(null);
              setB(null);
            }}
          >
            구간 반복 해제
          </Button>
          <span>
            {a === null ? '' : `A ${formatDuration(a)}`}
            {b === null ? '' : ` · B ${formatDuration(b)}`}
          </span>
        </div>
      </section>
      <SoundEffectsSettings />
      <details className="rounded-lg border border-[var(--c-border)] p-4">
        <summary className="cursor-pointer font-medium">10밴드 이퀄라이저</summary>
        <div className="mt-4 space-y-4">
          <label>
            프리셋{' '}
            <select
              aria-label="음악 이퀄라이저 프리셋"
              defaultValue="평탄"
              onChange={(event) =>
                equalize([...(EQ_PRESETS[event.target.value] ?? EQ_FREQS.map(() => 0))])
              }
            >
              {Object.keys(EQ_PRESETS).map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-5 gap-4 sm:grid-cols-10">
            {EQ_FREQS.map((frequency, band) => (
              <label key={frequency} className="grid min-w-0 gap-2 text-center text-xs">
                {frequency < 1000 ? `${frequency} Hz` : `${frequency / 1000} kHz`}
                <input
                  type="range"
                  className="w-full min-w-0"
                  aria-label={`음악 EQ ${frequency} Hz`}
                  min={-12}
                  max={12}
                  step={0.5}
                  value={gains[band] ?? 0}
                  onChange={(event) =>
                    equalize(
                      gains.map((gain, i) => (i === band ? Number(event.target.value) : gain)),
                    )
                  }
                />
                <span>{gains[band] ?? 0} dB</span>
              </label>
            ))}
          </div>
        </div>
      </details>
      <MusicVisualizer graph={graph} playing={playing} title={active?.name} />
      <section aria-label="음악 재생 목록">
        <h2 className="mb-2 font-semibold">재생 목록 · {tracks.length}곡</h2>
        <ul className="max-h-64 space-y-1 overflow-auto" aria-label="음악 목록">
          {tracks.map((track) => (
            <li key={track.id}>
              <button
                type="button"
                className="w-full rounded border border-[var(--c-border)] p-3 text-left aria-pressed:bg-[var(--c-surface-2)]"
                aria-pressed={active?.id === track.id}
                onClick={() => choose(track.id, false)}
                onDoubleClick={() => choose(track.id, true)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    choose(track.id, true);
                  }
                }}
              >
                {track.name}{' '}
                <small className="text-[var(--c-muted)]">
                  {track.format} · {formatBytes(track.size)}
                </small>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
