import { DSP_RADIO_STATIONS } from '../../../shared/music';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AudioGraph } from '../../library/audioGraph';
import { SoundEffectsSettings } from '../audio/SoundEffectsSettings';
import { Button } from '../../components/ui';
export function RadioDspPlayer(): ReactNode {
  const audio = useRef<HTMLAudioElement>(null),
    graph = useRef<AudioGraph | null>(null);
  const [station, setStation] = useState('');
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState(false),
    [level, setLevel] = useState(0);
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setLevel(graph.current?.level() ?? 0), 120);
    return () => clearInterval(timer);
  }, [playing]);
  useEffect(() => {
    const element = audio.current;
    return () => {
      element?.pause();
      element?.removeAttribute('src');
      element?.load();
      graph.current?.dispose();
    };
  }, []);
  return (
    <section
      aria-label="DSP 라디오"
      className="space-y-3 border-b border-[var(--c-border)] p-5 text-sm"
    >
      <h2 className="font-semibold">라디오 · Hongs Spatial</h2>
      <p className="text-xs text-[var(--c-muted)]">
        앱에서 듣기를 누르면 SomaFM의 공개 스트림에 접속하며 자체 DSP를 적용할 수 있습니다. 아래
        방송 사이트 재생은 별도이며 DSP가 적용되지 않습니다.
      </p>
      <div className="flex flex-wrap gap-2">
        {DSP_RADIO_STATIONS.map((item) => (
          <Button
            key={item.url}
            onClick={() => {
              setError('');
              setStation(item.name);
              const element = audio.current;
              if (!element) return;
              element.pause();
              element.src = item.url;
              void element
                .play()
                .catch(() =>
                  setError(
                    '방송을 열지 못했습니다. 아래 방송 사이트에서 재생하거나 다른 방송을 선택하세요.',
                  ),
                );
            }}
          >
            {item.name} · 앱에서 듣기
          </Button>
        ))}
      </div>
      <p role="status">{station ? '선택한 방송: ' + station : '방송을 선택하세요.'}</p>
      <audio
        ref={audio}
        controls
        crossOrigin="anonymous"
        aria-label="DSP 라디오 재생"
        className="w-full"
        onPause={() => setPlaying(false)}
        onPlay={() => {
          setPlaying(true);
          const element = audio.current;
          if (!element) return;
          graph.current ??= new AudioGraph(element);
          if (graph.current.ensure()) graph.current.resume();
          else setError('음향 효과를 연결하지 못했습니다.');
        }}
        onError={() => setError('방송 연결 또는 CORS 오류입니다. 아래 방송 사이트에서 재생하세요.')}
      />
      <meter aria-label="라디오 출력 레벨" min={0} max={1} value={level} className="w-full" />
      {error && <p role="alert">{error}</p>}
      <details>
        <summary>라디오 음향 효과</summary>
        <SoundEffectsSettings />
      </details>
    </section>
  );
}
