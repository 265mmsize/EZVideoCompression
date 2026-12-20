import { lazy, type ReactNode } from 'react';
import type { ViewSeed } from '../viewer/ViewerPage';
import type { WorkspaceId } from './workspaces';
import type { PlaybackListItem, PlaybackSession } from '../features/playback/playbackSession';
import type { NasWorkspaceSession } from '../features/nas/nasWorkspaceSession';

const Library = lazy(() =>
  import('../library/LibraryWorkspace').then((module) => ({ default: module.LibraryWorkspace })),
);
const Nas = lazy(() => import('../pages/NasPage').then((module) => ({ default: module.NasPage })));
const Player = lazy(() =>
  import('../pages/PlayerPage').then((module) => ({ default: module.PlayerPage })),
);
const Viewer = lazy(() =>
  import('../viewer/ViewerPage').then((module) => ({ default: module.ViewerPage })),
);
const Online = lazy(() =>
  import('../pages/OnlinePage').then((module) => ({ default: module.OnlinePage })),
);
const Music = lazy(() =>
  import('../pages/MusicPage').then((module) => ({ default: module.MusicPage })),
);
const Jobs = lazy(() =>
  import('../pages/JobsPage').then((module) => ({ default: module.JobsPage })),
);
const Video = lazy(() =>
  import('../pages/VideoEditorPage').then((module) => ({ default: module.VideoEditorPage })),
);
const Audio = lazy(() =>
  import('../pages/AudioEditorPage').then((module) => ({ default: module.AudioEditorPage })),
);
const Image = lazy(() =>
  import('../pages/ImageEditorPage').then((module) => ({ default: module.ImageEditorPage })),
);
const Compare = lazy(() =>
  import('../pages/ComparePage').then((module) => ({ default: module.ComparePage })),
);
const History = lazy(() =>
  import('../pages/HistoryPage').then((module) => ({ default: module.HistoryPage })),
);
const Settings = lazy(() =>
  import('../pages/SettingsPage').then((module) => ({ default: module.SettingsPage })),
);

export interface WorkspaceContext {
  nasSession: NasWorkspaceSession;
  navigate: (id: WorkspaceId) => void;
  openCompare: (id: string) => void;
  openImage: (path: string) => void;
  openViewer: (ids: string[], startId: string) => void;
  compareJobId: string | null;
  imagePath: string | null;
  captureRequest?: number;
  viewerSeed: ViewSeed | null;
  viewerKey: number;
  playbackSession: PlaybackSession | null;
  openPlayer: (id: string, items: PlaybackListItem[]) => void;
  openNativePlayer: () => void;
  registerBeforeLeave: (guard: () => Promise<boolean>) => () => void;
}

/** Exhaustive page wiring: a new workspace requires metadata and an implementation. */
const renderers: Record<WorkspaceId, (context: WorkspaceContext) => ReactNode> = {
  library: (ctx) => (
    <Library
      onNas={() => ctx.navigate('nas')}
      onOpenSettings={() => ctx.navigate('settings')}
      onCompare={ctx.openCompare}
      onEdit={ctx.openImage}
      onViewer={ctx.openViewer}
      onPlay={ctx.openPlayer}
    />
  ),
  nas: (ctx) => <Nas session={ctx.nasSession} onLibrary={() => ctx.navigate('library')} />,
  player: (ctx) => (
    <Player
      onLibrary={() => ctx.navigate('library')}
      session={ctx.playbackSession}
      onSelect={ctx.openPlayer}
      onNativePlay={ctx.openNativePlayer}
    />
  ),
  viewer: (ctx) => <Viewer key={ctx.viewerKey} seed={ctx.viewerSeed} />,
  online: () => <Online />,
  youtube: () => <Music />,
  jobs: () => <Jobs />,
  video: (ctx) => <Video registerBeforeLeave={ctx.registerBeforeLeave} />,
  audio: () => <Audio />,
  editor: (ctx) => (
    <Image
      key={ctx.imagePath ?? 'none'}
      initialPath={ctx.imagePath}
      captureRequest={ctx.captureRequest}
    />
  ),
  compare: (ctx) => <Compare key={ctx.compareJobId ?? 'none'} initialJobId={ctx.compareJobId} />,
  history: () => <History />,
  settings: () => <Settings />,
};
export function WorkspaceRouter({
  id,
  context,
}: {
  id: WorkspaceId;
  context: WorkspaceContext;
}): ReactNode {
  return renderers[id](context);
}
