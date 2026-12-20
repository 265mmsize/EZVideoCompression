import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AudioEditJob,
  AudioEditorSource,
  AudioRange,
  AudioWaveform,
} from '../../shared/audioEditor';
import { call } from '../api';
import { NasVideoPicker } from '../features/playback/NasVideoPicker';
import './AudioEditorPage.css';

const time = (n: number): string => `${Math.floor(n / 60)}:${(n % 60).toFixed(2).padStart(5, '0')}`;
export function AudioEditorPage() {
  const [source, setSource] = useState<AudioEditorSource | null>(null);
  const [trackIndex, setTrackIndex] = useState(0);
  const [wave, setWave] = useState<AudioWaveform>();
  const [selection, setSelection] = useState<AudioRange>({ start: 0, end: 1 });
  const [clip, setClip] = useState<AudioRange>({ start: 0, end: 1 });
  const [gain, setGain] = useState(0);
  const [rate, setRate] = useState<44100 | 48000>(48000);
  const [channels, setChannels] = useState<1 | 2>(2);
  const [scope, setScope] = useState('clip');
  const [job, setJob] = useState<AudioEditJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [nas, setNas] = useState(false);
  const [zoom, setZoom] = useState(1),
    [pan, setPan] = useState(0);
  const [cursor, setCursor] = useState(0),
    [loop, setLoop] = useState(false);
  const [preview, setPreview] = useState<AudioEditJob['preview']>();
  const audio = useRef<HTMLAudioElement>(null);
  const alive = useRef(true),
    revision = useRef(0),
    drag = useRef<number | null>(null);
  const track = source?.tracks.find((v) => v.index === trackIndex);
  const duration = track?.duration ?? 1;
  const width = duration / zoom,
    start = Math.min(pan, duration - width);
  function stopPreview() {
    audio.current?.pause();
    audio.current?.removeAttribute('src');
    audio.current?.load();
    setPreview(undefined);
  }
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      void call('audioEdit:cancel').catch(() => {});
    };
  }, []);
  useEffect(() => {
    const element = audio.current;
    return () => {
      element?.pause();
      element?.removeAttribute('src');
      element?.load();
    };
  }, [source?.id]);
  async function follow(initial: AudioEditJob, token: number) {
    let value = initial;
    while (alive.current && token === revision.current) {
      setJob(value);
      if (value.state !== 'running') {
        if (value.state === 'done') {
          if (value.waveform) setWave(value.waveform);
          if (value.preview) setPreview(value.preview);
        } else if (value.error) setError(value.error);
        return;
      }
      await new Promise((r) => setTimeout(r, 250));
      if (token !== revision.current) return;
      value = await call('audioEdit:status', { id: value.id });
    }
  }
  async function run(action: (token: number) => Promise<void>) {
    const token = ++revision.current;
    setBusy(true);
    setError('');
    setJob(null);
    try {
      await action(token);
    } catch (e) {
      if (alive.current && token === revision.current)
        setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive.current && token === revision.current) setBusy(false);
    }
  }
  async function accept(value: AudioEditorSource, index: number, token: number) {
    if (!alive.current || token !== revision.current) return;
    stopPreview();
    setSource(value);
    setTrackIndex(index);
    setWave(undefined);
    setZoom(1);
    setPan(0);
    const selectedTrack = value.tracks.find((v) => v.index === index);
    if (!selectedTrack) throw new Error('오디오 트랙이 없습니다.');
    const length = selectedTrack.duration;
    setClip({ start: 0, end: length });
    setSelection({ start: 0, end: Math.min(length, 30) });
    await follow(
      await call('audioEdit:waveform', { sourceId: value.id, trackIndex: index }),
      token,
    );
  }
  function update(range: AudioRange) {
    stopPreview();
    setSelection(range);
  }
  const envelope = useMemo(() => {
    if (!wave) return '';
    let d = '';
    for (let x = 0; x < 1000; x++) {
      const a = Math.floor((start + (x / 1000) * width) / wave.bucketSeconds);
      const b = Math.min(
        wave.peaks.length,
        Math.max(a + 1, Math.ceil((start + ((x + 1) / 1000) * width) / wave.bucketSeconds)),
      );
      let peak = 0;
      for (let i = a; i < b; i++) peak = Math.max(peak, wave.peaks[i] ?? 0);
      d += `M${x},${100 - peak * 90}V${100 + peak * 90}`;
    }
    return d;
  }, [wave, start, width]);
  function pointer(event: React.PointerEvent<SVGSVGElement>): number {
    const box = event.currentTarget.getBoundingClientRect();
    return Math.max(
      clip.start,
      Math.min(clip.end, start + ((event.clientX - box.left) / box.width) * width),
    );
  }
  function render(kind: 'preview' | 'export') {
    if (!source || !track) return;
    stopPreview();
    void run(async (token) => {
      const request = {
        sourceId: source.id,
        trackIndex,
        range: kind === 'preview' || scope === 'selection' ? selection : clip,
        gainDb: gain,
        sampleRate: rate,
        channels,
      };
      const value =
        kind === 'preview'
          ? await call('audioEdit:preview', request)
          : await call('audioEdit:export', request);
      if (value) await follow(value, token);
    });
  }
  const valid =
    selection.end - selection.start >= 0.01 &&
    selection.start >= clip.start &&
    selection.end <= clip.end;
  return (
    <section className="audio-editor">
      <header>
        <div>
          <h2>오디오 편집</h2>
          <p>원본을 보존하며 구간을 편집하고 새 WAV 파일로 저장합니다.</p>
        </div>
        <button
          disabled={busy}
          onClick={() => {
            stopPreview();
            void run(async (token) => {
              const value = await call('audioEdit:open');
              if (value) await accept(value, value.tracks[0]?.index ?? 0, token);
            });
          }}
        >
          파일 열기
        </button>
        <button disabled={busy} onClick={() => setNas(true)}>
          NAS에서 열기
        </button>
      </header>
      {error && <p role="alert">{error}</p>}
      {busy && (
        <div role="status">
          <progress value={job?.progress ?? 0} max={1} /> 처리 중 ·{' '}
          {Math.round((job?.progress ?? 0) * 100)}%{' '}
          <button
            onClick={() => {
              void call('audioEdit:cancel');
            }}
          >
            취소
          </button>
        </div>
      )}
      {!source ? (
        <div className="audio-empty">오디오 또는 영상 파일을 열어 오디오 트랙을 편집하세요.</div>
      ) : (
        <>
          <div className="audio-meta">
            <strong>{source.name}</strong>
            <label>
              오디오 트랙{' '}
              <select
                disabled={busy}
                value={trackIndex}
                onChange={(e) => {
                  const index = Number(e.target.value);
                  void run((token) => accept(source, index, token));
                }}
              >
                {source.tracks.map((v) => (
                  <option key={v.index} value={v.index}>
                    {v.index} · {v.codec} · {v.sampleRate} Hz · {v.channels}채널 ·{' '}
                    {v.bitDepth ? `${v.bitDepth}bit` : '압축 오디오'}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="audio-edit-grid">
            <main>
              <p>편집 상태는 이 화면에서만 유지됩니다. 이동하기 전에 WAV로 저장하세요.</p>
              <div className="audio-tools">
                {!wave && (
                  <button
                    disabled={busy}
                    onClick={() => {
                      void run(async (token) => {
                        await follow(
                          await call('audioEdit:waveform', { sourceId: source.id, trackIndex }),
                          token,
                        );
                      });
                    }}
                  >
                    파형 다시 생성
                  </button>
                )}
                <button
                  disabled={!wave || busy || zoom >= 64}
                  onClick={() => setZoom(Math.min(64, zoom * 2))}
                >
                  확대 +
                </button>
                <button
                  disabled={busy || zoom <= 1}
                  onClick={() => {
                    setZoom(Math.max(1, zoom / 2));
                    setPan(0);
                  }}
                >
                  축소 −
                </button>
                <span>
                  {time(start)} — {time(start + width)}
                </span>
              </div>
              <svg
                aria-label="오디오 파형 · 아래 시간 입력으로도 구간 선택 가능"
                role="img"
                viewBox="0 0 1000 200"
                preserveAspectRatio="none"
                className="audio-wave"
                onPointerDown={(e) => {
                  if (!wave || busy) return;
                  drag.current = pointer(e);
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => {
                  if (drag.current === null || busy) return;
                  const value = pointer(e);
                  update({
                    start: Math.min(value, drag.current),
                    end: Math.max(value, drag.current),
                  });
                }}
                onPointerUp={() => {
                  drag.current = null;
                }}
                onPointerCancel={() => {
                  drag.current = null;
                }}
              >
                <path d={envelope} stroke="currentColor" strokeWidth="1" />
                <rect
                  x={((selection.start - start) / width) * 1000}
                  y="0"
                  width={((selection.end - selection.start) / width) * 1000}
                  height="200"
                  fill="currentColor"
                  opacity=".18"
                />
                <line
                  x1={((cursor - start) / width) * 1000}
                  x2={((cursor - start) / width) * 1000}
                  y1="0"
                  y2="200"
                  stroke="var(--text-primary, #fff)"
                  strokeWidth="2"
                />
              </svg>
              <div className="audio-ruler">
                {Array.from({ length: 6 }, (_, i) => (
                  <span key={i}>{time(start + (width * i) / 5)}</span>
                ))}
              </div>
              <label>
                가로 이동{' '}
                <input
                  aria-label="파형 가로 이동"
                  type="range"
                  min="0"
                  max={Math.max(0, duration - width)}
                  step="0.01"
                  value={start}
                  disabled={busy || zoom === 1}
                  onChange={(e) => setPan(Number(e.target.value))}
                />
              </label>
              <div className="audio-tools">
                {(['start', 'end'] as const).map((key) => (
                  <label key={key}>
                    {key === 'start' ? '시작(초)' : '종료(초)'}{' '}
                    <input
                      type="number"
                      step="0.01"
                      min={clip.start}
                      max={clip.end}
                      value={selection[key]}
                      disabled={busy}
                      onChange={(e) => update({ ...selection, [key]: Number(e.target.value) })}
                    />
                  </label>
                ))}
                <span>선택 {time(Math.max(0, selection.end - selection.start))}</span>
              </div>
              <div className="audio-tools">
                <button
                  disabled={busy || !valid}
                  onClick={() => {
                    stopPreview();
                    setClip({ ...selection });
                  }}
                >
                  선택 구간만 남기기
                </button>
                <button
                  disabled={busy}
                  onClick={() => {
                    stopPreview();
                    setClip({ start: 0, end: duration });
                    setSelection({ start: 0, end: duration });
                  }}
                >
                  전체 구간 복원
                </button>
              </div>
              <p>
                편집 결과: {time(clip.start)} — {time(clip.end)} · {time(clip.end - clip.start)}
              </p>
              <div className="audio-preview">
                <button disabled={busy || !valid} onClick={() => render('preview')}>
                  선택 구간 미리 듣기
                </button>
                <label>
                  <input
                    type="checkbox"
                    checked={loop}
                    onChange={(e) => setLoop(e.target.checked)}
                  />{' '}
                  반복
                </label>
                <small>최대 120초 · WAV 출력과 동일한 처리</small>
                <audio
                  ref={audio}
                  controls
                  src={preview?.url}
                  loop={loop}
                  onTimeUpdate={(e) =>
                    setCursor((preview?.range.start ?? 0) + e.currentTarget.currentTime)
                  }
                />
              </div>
            </main>
            <aside>
              <h3>클립 및 출력</h3>
              <label>
                음량 {gain} dB
                <input
                  type="range"
                  min="-24"
                  max="12"
                  step="0.5"
                  value={gain}
                  disabled={busy}
                  onChange={(e) => {
                    stopPreview();
                    setGain(Number(e.target.value));
                  }}
                />
              </label>
              <p>양의 게인은 클리핑을 일으킬 수 있습니다. 미리 듣기로 확인하세요.</p>
              <label>
                샘플레이트
                <select
                  disabled={busy}
                  value={rate}
                  onChange={(e) => {
                    stopPreview();
                    setRate(Number(e.target.value) as 44100 | 48000);
                  }}
                >
                  <option value={44100}>44,100 Hz</option>
                  <option value={48000}>48,000 Hz</option>
                </select>
              </label>
              <label>
                출력 채널
                <select
                  disabled={busy}
                  value={channels}
                  onChange={(e) => {
                    stopPreview();
                    setChannels(Number(e.target.value) as 1 | 2);
                  }}
                >
                  <option value={1}>모노</option>
                  <option value={2}>스테레오</option>
                </select>
              </label>
              <label>
                내보낼 범위
                <select disabled={busy} value={scope} onChange={(e) => setScope(e.target.value)}>
                  <option value="clip">전체 편집 결과</option>
                  <option value="selection">선택 구간</option>
                </select>
              </label>
              <p>
                WAV · PCM 16bit
                <br />
                기존 파일 덮어쓰기 금지
              </p>
              <button disabled={busy || !valid || !wave} onClick={() => render('export')}>
                새 WAV 저장
              </button>
              {job?.state === 'done' && job.outputPath && (
                <p role="status">저장 완료: {job.outputPath}</p>
              )}
            </aside>
          </div>
        </>
      )}
      {nas && (
        <NasVideoPicker
          initial={{ id: '', relativePath: '' }}
          onLocation={() => {}}
          onStart={() => {}}
          onPlayed={() => {}}
          onClose={() => setNas(false)}
          onAudioEdit={(value) => {
            setNas(false);
            void run((token) => accept(value, value.tracks[0]?.index ?? 0, token));
          }}
        />
      )}
    </section>
  );
}
