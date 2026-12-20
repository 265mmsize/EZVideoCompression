import type { ReactNode } from 'react';
import { Button } from '../../components/ui';
import { DEFAULT_DSP, DSP_PRESETS, setDsp, useDsp } from './dspSettings';

export function SoundEffectsSettings(): ReactNode {
  const settings = useDsp();
  return (
    <section
      aria-label="Hongs Spatial 음향 효과"
      className="space-y-3 rounded-lg border border-[var(--c-border)] p-4 text-sm"
    >
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="mr-auto font-semibold">Hongs Spatial · 자체 DSP</h2>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            aria-label="자체 DSP 사용"
            checked={settings.enabled}
            onChange={(event) => setDsp({ enabled: event.target.checked })}
          />
          음향 효과 사용
        </label>
        <Button onClick={() => setDsp(DEFAULT_DSP)}>음향 효과 초기화</Button>
      </div>
      <p className="text-xs text-[var(--c-muted)]">
        앱 안의 음악·영상, HongsPlayer 전용 창과 앱에서 듣는 직접 스트림 라디오에 적용합니다. 온라인
        OTT·방송 사이트 재생에는 적용되지 않습니다. Dolby 인증 효과가 아닌 자체 헤드폰용 스테레오
        공간음향입니다.
      </p>
      <div className="flex flex-wrap gap-2">
        {Object.entries(DSP_PRESETS).map(([name, preset]) => (
          <Button key={name} onClick={() => setDsp(preset)}>
            {name}
          </Button>
        ))}
      </div>
      <fieldset disabled={!settings.enabled} className="grid gap-3 sm:grid-cols-2">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={settings.voice}
            onChange={(event) => setDsp({ voice: event.target.checked })}
          />
          음성 강조
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={settings.normalize}
            onChange={(event) => setDsp({ normalize: event.target.checked })}
          />
          음량 평준화
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={settings.limiter}
            onChange={(event) => setDsp({ limiter: event.target.checked })}
          />
          피크 리미터
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={settings.spatial}
            onChange={(event) => setDsp({ spatial: event.target.checked })}
          />
          헤드폰 공간음향
        </label>
        <label className="grid min-w-0 gap-1">
          음성 강조 강도 · {settings.voiceAmount}%
          <input
            className="w-full"
            type="range"
            aria-label="음성 강조 강도"
            min={0}
            max={100}
            value={settings.voiceAmount}
            onChange={(event) => setDsp({ voiceAmount: Number(event.target.value) })}
          />
        </label>
        <label className="grid min-w-0 gap-1">
          공간음향 강도 · {settings.spatialAmount}%
          <input
            className="w-full"
            type="range"
            aria-label="공간음향 강도"
            min={0}
            max={100}
            value={settings.spatialAmount}
            onChange={(event) => setDsp({ spatialAmount: Number(event.target.value) })}
          />
        </label>
        <label className="grid min-w-0 gap-1">
          피크 상한 · {settings.ceilingDb} dBFS
          <input
            className="w-full"
            type="range"
            aria-label="리미터 피크 상한"
            min={-12}
            max={-0.3}
            step={0.1}
            value={settings.ceilingDb}
            onChange={(event) => setDsp({ ceilingDb: Number(event.target.value) })}
          />
        </label>
      </fieldset>
      <p className="text-xs text-[var(--c-muted)]">
        음량 평준화는 압축과 보상 게인 방식입니다. 리미터는 샘플 피크를 제한하며 True Peak/LUFS 인증
        처리는 아닙니다. 공간음향 사용 시 실제 다채널·Atmos 객체를 복원하는 것은 아닙니다.
      </p>
    </section>
  );
}
