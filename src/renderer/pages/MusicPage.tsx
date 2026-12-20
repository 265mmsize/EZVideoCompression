import { RadioDspPlayer } from '../features/music/RadioDspPlayer';
import { useState, type ReactNode } from 'react';
import { Button } from '../components/ui';
import { OnlinePage } from './OnlinePage';
import { MusicPlayer } from '../features/music/MusicPlayer';
import { RADIO_SERVICES } from '../../shared/music';

export function MusicPage(): ReactNode {
  const [tab, setTab] = useState<'youtube' | 'files' | 'radio'>('youtube');
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        className="music-mode-tabs flex gap-2 border-b border-[var(--c-border)] px-5 py-3"
        role="tablist"
        aria-label="뮤직 모드"
      >
        {(
          [
            { id: 'youtube', name: 'YouTube Music' },
            { id: 'files', name: '음악 파일' },
            { id: 'radio', name: '온라인 라디오' },
          ] as const
        ).map((item) => (
          <Button
            key={item.id}
            role="tab"
            variant={tab === item.id ? 'secondary' : 'ghost'}
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
          >
            {item.name}
          </Button>
        ))}
      </div>
      <div
        className="min-h-0 flex-1"
        role="tabpanel"
        aria-label={
          tab === 'youtube' ? 'YouTube Music' : tab === 'files' ? '음악 파일' : '온라인 라디오'
        }
      >
        {tab === 'youtube' ? (
          <OnlinePage
            key="music"
            title="YouTube Music"
            services={[{ name: 'YouTube Music', url: 'https://music.youtube.com/' }]}
            description="공식 YouTube Music에서 음악과 재생 목록을 감상하세요."
            notice="서비스를 선택하면 YouTube Music에 접속합니다. 계정과 구독에 따른 이용 조건은 공식 서비스가 적용합니다. 로그인은 잠금·앱 종료 시 지워집니다."
          />
        ) : tab === 'files' ? (
          <MusicPlayer />
        ) : (
          <div className="flex h-full min-h-0 flex-col overflow-auto">
            <RadioDspPlayer />
            <div className="min-h-96 flex-1">
              <OnlinePage
                key="radio"
                title="온라인 라디오"
                services={RADIO_SERVICES}
                description="공식 방송 페이지나 공개 HTTPS 스트림 주소로 청취하세요."
                notice="방송을 선택하면 해당 방송사에 접속합니다. 지역·계정 제한과 방송 주소 변경으로 재생이 제한될 수 있습니다. 파일로 녹음하거나 저장하지 않습니다."
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
