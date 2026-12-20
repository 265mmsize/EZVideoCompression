import { useState, type ComponentProps, type ReactNode } from 'react';
import { LibraryPage } from './LibraryPage';
import { CinemaPage } from '../features/cinema/CinemaPage';
import { PlexPage } from '../features/plex/PlexPage';

export function LibraryWorkspace({
  onNas,
  onOpenSettings,
  ...props
}: ComponentProps<typeof LibraryPage> & {
  onNas: () => void;
  onOpenSettings: () => void;
}): ReactNode {
  const [mode, setMode] = useState<'cinema' | 'files' | 'plex'>(() => {
    const saved = localStorage.getItem('library-mode');
    return saved === 'files' || saved === 'plex' ? saved : 'cinema';
  });
  const change = (value: 'cinema' | 'files' | 'plex'): void => {
    setMode(value);
    localStorage.setItem('library-mode', value);
  };
  return (
    <div className="library-workspace">
      <nav className="library-mode" aria-label="라이브러리 보기">
        <button aria-pressed={mode === 'cinema'} onClick={() => change('cinema')}>
          영상 컬렉션
        </button>
        <button aria-pressed={mode === 'files'} onClick={() => change('files')}>
          파일 관리
        </button>
        <button aria-pressed={mode === 'plex'} onClick={() => change('plex')}>
          Plex
        </button>
      </nav>
      <div className="library-workspace-content">
        {mode === 'cinema' ? (
          <CinemaPage onNas={onNas} onFiles={() => change('files')} />
        ) : mode === 'plex' ? (
          <PlexPage onOpenSettings={onOpenSettings} />
        ) : (
          <LibraryPage {...props} />
        )}
      </div>
    </div>
  );
}
