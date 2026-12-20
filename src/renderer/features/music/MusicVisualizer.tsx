import { readVisualBands } from './visualizerAnalysis';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { AudioGraph } from '../../library/audioGraph';
import { Button } from '../../components/ui';
import { useBrowserState } from '../browser/BrowserSessionContext';
import {
  drawMusicVisualization,
  type VisualizerMode,
  type VisualizerPalette,
} from './visualizerDrawing';
import './musicVisualizer.css';

export function MusicVisualizer({
  graph,
  playing,
  title,
}: {
  graph: RefObject<AudioGraph | null>;
  playing: boolean;
  title: string | undefined;
}): ReactNode {
  const canvas = useRef<HTMLCanvasElement>(null),
    frameCount = useRef(0);
  const [mode, setMode] = useBrowserState<VisualizerMode>('music:visual:mode', 'spectrum');
  const [palette, setPalette] = useBrowserState<VisualizerPalette>(
    'music:visual:palette',
    'aurora',
  );
  const [expanded, setExpanded] = useBrowserState('music:visual:expanded', false);
  const [enabled, setEnabled] = useBrowserState('music:visual:enabled', true);
  const [metrics, setMetrics] = useState({ rms: 0, peakHz: 0, frames: 0, visible: false });

  useEffect(() => {
    const element = canvas.current,
      context = element?.getContext('2d');
    if (!element || !context) return;
    let request = 0,
      disposed = false,
      visible = true,
      width = 1,
      height = 1,
      lastDraw = 0,
      lastReport = 0;
    let frequencies = new Uint8Array(256),
      waveform = new Float32Array(512);
    const bands = new Float32Array(80);
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const active = (): boolean => enabled && playing && visible && !document.hidden;
    const render = (time: number): void => {
      if (disposed) return;
      request = 0;
      const live = active();
      if (live && time - lastDraw < (reducedMotion.matches ? 100 : 1000 / 30)) {
        request = requestAnimationFrame(render);
        return;
      }
      lastDraw = time;
      const engine = graph.current;
      if (engine && engine.visualizationSize !== waveform.length) {
        waveform = new Float32Array(engine.visualizationSize);
        frequencies = new Uint8Array(engine.visualizationSize / 2);
      }
      const signal = live && engine?.readVisualization(frequencies, waveform);
      if (!signal) {
        frequencies.fill(0);
        waveform.fill(0);
        bands.fill(0);
      }
      let power = 0;
      for (const value of waveform) power += value * value;
      const rms = Math.sqrt(power / waveform.length);
      const peakHz = readVisualBands(frequencies, bands, engine?.sampleRate ?? 48000);
      if (visible && !document.hidden) {
        drawMusicVisualization(context, width, height, bands, waveform, mode, palette, rms);
        frameCount.current++;
      }
      if (!live || time - lastReport > 200) {
        setMetrics({ rms, peakHz, frames: frameCount.current, visible });
        lastReport = time;
      }
      if (live) request = requestAnimationFrame(render);
    };
    const schedule = (): void => {
      cancelAnimationFrame(request);
      request = 0;
      if (!disposed && !document.hidden) request = requestAnimationFrame(render);
    };
    const resize = new ResizeObserver(([entry]) => {
      if (!entry) return;
      width = Math.max(1, entry.contentRect.width);
      height = Math.max(1, entry.contentRect.height);
      const ratio = Math.min(window.devicePixelRatio, 1.5);
      element.width = Math.min(2400, Math.round(width * ratio));
      element.height = Math.min(1080, Math.round(height * ratio));
      context.setTransform(element.width / width, 0, 0, element.height / height, 0, 0);
      schedule();
    });
    resize.observe(element);
    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? false;
      schedule();
    });
    intersection.observe(element);
    document.addEventListener('visibilitychange', schedule);
    reducedMotion.addEventListener('change', schedule);
    schedule();
    return () => {
      disposed = true;
      cancelAnimationFrame(request);
      resize.disconnect();
      intersection.disconnect();
      document.removeEventListener('visibilitychange', schedule);
      reducedMotion.removeEventListener('change', schedule);
    };
  }, [graph, playing, enabled, mode, palette]);

  const db =
    metrics.rms > 0.00001
      ? `${Math.max(-100, 20 * Math.log10(metrics.rms)).toFixed(1)} dBFS`
      : '−∞ dBFS';
  return (
    <section
      aria-label="음악 시각화"
      className={`music-visualizer ${expanded ? 'is-expanded' : ''}`}
    >
      <header className="music-visualizer-header">
        <div className="music-visualizer-brand">
          <span className="music-visualizer-eyebrow">HONGS · AUDIO STAGE</span>
          <h2>음악 시각화</h2>
        </div>
        <div role="tablist" aria-label="시각화 모드" className="music-visualizer-modes">
          {(
            [
              { id: 'spectrum', name: '스펙트럼' },
              { id: 'aurora', name: '오로라' },
              { id: 'wave', name: '파형' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={mode === item.id}
              onClick={() => setMode(item.id)}
            >
              {item.name}
            </button>
          ))}
        </div>
        <label className="sr-only" htmlFor="music-visualizer-palette">
          시각화 색상
        </label>
        <select
          id="music-visualizer-palette"
          aria-label="시각화 색상"
          value={palette}
          onChange={(event) => setPalette(event.target.value as VisualizerPalette)}
        >
          <option value="aurora">오로라 블루</option>
          <option value="ember">앰버 로즈</option>
        </select>
        <Button aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? '기본 크기' : '크게 보기'}
        </Button>
        <Button aria-pressed={enabled} onClick={() => setEnabled(!enabled)}>
          {enabled ? '시각화 끄기' : '시각화 켜기'}
        </Button>
      </header>
      <div className="music-visualizer-stage">
        <div className="music-visualizer-track">
          <span className={playing && enabled && metrics.visible ? 'is-live' : ''} />
          <span className="music-visualizer-track-name" title={title}>
            {title ?? '음악을 선택하세요'}
          </span>
          <span className="music-visualizer-state">
            {!enabled ? '시각화 꺼짐' : playing ? '재생 중' : title ? '일시정지' : '재생 대기'}
          </span>
        </div>
        <canvas
          ref={canvas}
          role="img"
          aria-label="실시간 음악 스펙트럼과 파형"
          data-frames={metrics.frames}
        >
          실제 음악 출력의 주파수와 파형 시각화
        </canvas>
        {!playing && (
          <div className="music-visualizer-idle">
            <span>LISTEN. FEEL. IMMERSE.</span>
            <p>
              {title
                ? '재생을 누르면 음악에 반응합니다.'
                : '음악을 열고 나만의 사운드 스테이지를 시작하세요.'}
            </p>
          </div>
        )}
        <div className="music-visualizer-scale" aria-hidden="true">
          {mode === 'wave' ? (
            <>
              <span>최근 출력 파형</span>
              <span>시간 →</span>
            </>
          ) : (
            <>
              <span>40 Hz</span>
              <span>200 Hz</span>
              <span>1 kHz</span>
              <span>5 kHz</span>
              <span>20 kHz</span>
            </>
          )}
        </div>
      </div>
      <footer className="music-visualizer-footer">
        <span>앱 내부 재생 · EQ / 음향 효과 출력 기준</span>
        <div>
          <meter min={0} max={1} value={Math.min(1, metrics.rms)} aria-label="시각화 출력 레벨" />
          <output aria-label="시각화 출력 음량">{db}</output>
          <output aria-label="시각화 주요 주파수" data-hz={Math.round(metrics.peakHz)}>
            {metrics.peakHz ? `${Math.round(metrics.peakHz).toLocaleString()} Hz` : '— Hz'}
          </output>
        </div>
      </footer>
    </section>
  );
}
