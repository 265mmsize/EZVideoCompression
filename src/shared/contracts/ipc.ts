import type { CaptureCommand, CaptureOptions, CaptureWorkspace } from '../capture';
import type { AudioEditorSource, AudioEditRequest, AudioEditJob } from '../audioEditor';
import type { DspSettings } from '../audioDsp';
import type { MusicTrack } from '../music';
import type { OnlineBrowserCommand, OnlineBrowserStatus } from '../onlineBrowser';
/**
 * IPC 계약 (Renderer ↔ Preload ↔ Main).
 *
 * - 채널 이름과 요청·응답 타입은 이 파일이 유일한 출처다.
 * - Main 은 src/shared/schemas/ipc.schemas.ts 의 zod 스키마로 모든 요청을 검증한다.
 * - Renderer 는 contextBridge 로 노출된 제한된 함수만 호출할 수 있다.
 */
import type { CinemaImportState } from '../cinema';
import type { PlexConfig, PlexStatus, PlexLibrary, PlexPage, PlexListRequest } from '../plex';
import type {
  TranslatorConfig,
  TranslatorStatus,
  TranslateCaptionRequest,
  DualCaptionRequest,
} from '../translation';
import type {
  OnlineSubtitleSettings,
  OnlineSubtitleConfig,
  OnlineSubtitleCandidate,
  OnlineSubtitleDocument,
  OnlineSubtitleApplied,
  SubtitleLanguage,
} from '../onlineSubtitles';
import type {
  CinemaCatalog,
  CinemaMovie,
  CinemaQuery,
  MovieInfo,
  MovieCandidate,
  MovieProviderStatus,
} from '../cinema';
import type {
  AddResult,
  AppSettings,
  CacheStats,
  CutMode,
  LibraryCutResult,
  LibraryAudioResult,
  CaptureResult,
  CaptureSource,
  EditProject,
  EditProjectSummary,
  EditRenderMode,
  EditRenderProgress,
  EditSourceInfo,
  ImageExportTarget,
  CompressionMode,
  DuplicateGroup,
  ImageEditOps,
  ImageExportFormat,
  ImageExportRequest,
  ImageExportResult,
  ImageInfo,
  ImagePreview,
  IndexingState,
  JobSettings,
  JobView,
  LibraryItem,
  LibraryQuery,
  LibraryRoot,
  LibraryTreeNode,
  MediaLabel,
  MediaRef,
  MediaSource,
  NativePlayerStatus,
  PlayerStatus,
  PlayerCommand,
  PreviewAsset,
  PreviewProgress,
  QueueState,
  ToolStatus,
} from '../types/domain';
import type { AppErrorPayload } from '../types/errors';
import type { AuthStatus } from '../auth';
import type { YouTubeTarget } from '../youtube';
import type { NasConnection, NasListing } from '../nas';
import type { NasDirectory, NasFileOperation, NasFileTask, NasTrashItem } from '../nas';

/** 요청 → 응답 채널 */
export interface InvokeContract {
  'plex:status': { request: void; response: PlexStatus };
  'plex:configure': { request: PlexConfig; response: PlexStatus };
  'plex:sections': { request: { context: string }; response: PlexLibrary[] };
  'plex:list': { request: PlexListRequest; response: PlexPage };
  'plex:poster': { request: { context: string; itemId: string }; response: string | null };
  'plex:play': {
    request: { context: string; itemId: string; resume: boolean };
    response: PlayerStatus;
  };
  'plex:watched': {
    request: { context: string; itemId: string; watched: boolean };
    response: { updated: boolean };
  };
  'translator:status': { request: void; response: TranslatorStatus };
  'translator:configure': { request: TranslatorConfig; response: TranslatorStatus };
  'translator:translate': { request: TranslateCaptionRequest; response: { texts: string[] } };
  'player:dualCaption': { request: DualCaptionRequest; response: PlayerStatus };
  'subtitles:online.status': { request: void; response: OnlineSubtitleSettings };
  'subtitles:online.configure': { request: OnlineSubtitleConfig; response: OnlineSubtitleSettings };
  'subtitles:online.search': {
    request: { itemId: string; query: string; language: SubtitleLanguage };
    response: OnlineSubtitleCandidate[];
  };
  'subtitles:online.download': {
    request: {
      itemId: string;
      candidateId: string;
      target: 'browser' | 'native';
      saveBesideVideo?: boolean;
    };
    response: OnlineSubtitleApplied;
  };
  'subtitles:online.apply': {
    request: { itemId: string; subtitleId: string; target: 'browser' | 'native' };
    response: OnlineSubtitleApplied;
  };
  'subtitles:online.saved': { request: { itemId: string }; response: OnlineSubtitleDocument[] };
  'subtitles:online.saveSidecar': {
    request: { itemId: string; subtitleId: string };
    response: { fileName: string };
  };
  'cinema:import.start': { request: { ids: string[] }; response: CinemaImportState };
  'cinema:import.cancel': { request: void; response: CinemaImportState };
  'cinema:import.status': { request: void; response: CinemaImportState };
  'cinema:nas.add': { request: { id: string }; response: LibraryRoot };
  'cinema:query': { request: CinemaQuery; response: CinemaCatalog };
  'cinema:get': { request: { id: string }; response: CinemaMovie };
  'cinema:save': { request: { id: string; info: MovieInfo }; response: CinemaMovie };
  'cinema:flags': {
    request: { id: string; watchlist?: boolean; watched?: boolean };
    response: CinemaMovie;
  };
  'cinema:sidecar': { request: { id: string }; response: CinemaMovie };
  'cinema:poster': { request: { id: string }; response: CinemaMovie | null };
  'cinema:provider.status': { request: void; response: MovieProviderStatus };
  'cinema:provider.configure': {
    request: { enabled: boolean; token?: string };
    response: MovieProviderStatus;
  };
  'cinema:search': { request: { query: string }; response: MovieCandidate[] };
  'cinema:match': { request: { id: string; movieId: number }; response: CinemaMovie };
  'cinema:play': { request: { id: string; resume: boolean }; response: PlayerStatus };
  'cinema:sync': { request: { rootId: string | null }; response: { queued: number } };
  'audioEdit:open': { request: void; response: AudioEditorSource | null };
  'audioEdit:nas.open': {
    request: { id: string; relativePath: string };
    response: AudioEditorSource;
  };
  'audioEdit:waveform': {
    request: { sourceId: string; trackIndex: number };
    response: AudioEditJob;
  };
  'audioEdit:preview': { request: AudioEditRequest; response: AudioEditJob };
  'audioEdit:export': { request: AudioEditRequest; response: AudioEditJob | null };
  'audioEdit:status': { request: { id: string }; response: AudioEditJob };
  'audioEdit:cancel': { request: void; response: void };
  'player:dsp': { request: DspSettings; response: PlayerStatus };
  'music:folder': { request: void; response: { tracks: MusicTrack[]; added: number } | null };
  'music:nasFolder': {
    request: { id: string; relativePath: string };
    response: { tracks: MusicTrack[]; added: number };
  };
  'music:cancel': { request: void; response: void };
  'music:pick': { request: void; response: MusicTrack[] | null };
  'music:nas': { request: { id: string; relativePath: string }; response: MusicTrack[] };
  'music:native': { request: { id: string }; response: PlayerStatus };
  'online:browser': { request: OnlineBrowserCommand; response: OnlineBrowserStatus };
  'youtube:openExternal': { request: YouTubeTarget; response: { opened: boolean } };
  'youtube:openMusic': { request: void; response: { opened: boolean } };
  'youtube:clipboardUrl': { request: void; response: string | null };
  'auth:status': { request: void; response: AuthStatus };
  'auth:unlock': { request: { password: string }; response: AuthStatus };
  'auth:lock': { request: void; response: AuthStatus };
  'auth:configure': {
    request: { currentPassword: string; primaryPassword: string; coverPassword: string };
    response: AuthStatus;
  };
  'auth:disable': { request: { currentPassword: string }; response: AuthStatus };
  'nas:list': { request: void; response: NasConnection[] };
  'nas:directory': {
    request: { id: string; relativePath: string; offset: number; foldersOnly?: boolean };
    response: NasDirectory;
  };
  'nas:files.start': { request: NasFileOperation; response: NasFileTask };
  'nas:files.tasks': { request: void; response: NasFileTask[] };
  'nas:files.cancel': { request: { id: string }; response: NasFileTask };
  'nas:files.trash': { request: { id: string }; response: NasTrashItem[] };
  'nas:files.upload': { request: { id: string; parent: string }; response: NasFileTask | null };
  'nas:files.download': { request: { id: string; paths: string[] }; response: NasFileTask | null };
  'nas:files.copyPath': { request: { id: string; paths: string[] }; response: { copied: boolean } };
  'nas:files.explorer': {
    request: { id: string; relativePath: string };
    response: { opened: boolean };
  };
  'nas:credentials.status': {
    request: { id: string };
    response: { saved: boolean; username: string };
  };
  'nas:credentials.save': {
    request: { id: string; username: string; password: string };
    response: { saved: boolean; username: string };
  };
  'nas:credentials.remove': { request: { id: string }; response: { removed: boolean } };
  'nas:save': { request: { name: string; path: string }; response: NasConnection };
  'nas:remove': { request: { id: string }; response: { removed: boolean } };
  'nas:browse': {
    request: { id: string; relativePath: string; offset: number };
    response: NasListing;
  };
  'nas:play': { request: { id: string; relativePath: string }; response: PlayerStatus };
  'nas:explorer': { request: { id: string }; response: { opened: boolean } };
  'nas:addLibrary': {
    request: { id: string; relativePath: string; includeSubfolders: boolean };
    response: LibraryRoot;
  };
  'player:status': { request: void; response: PlayerStatus };
  'player:open': { request: { itemId: string }; response: PlayerStatus };
  'player:command': { request: PlayerCommand; response: PlayerStatus };
  'player:close': { request: void; response: PlayerStatus };
  'native:status': { request: void; response: NativePlayerStatus };
  'native:open': { request: { itemId: string }; response: NativePlayerStatus };
  'native:stop': { request: void; response: NativePlayerStatus };
  'app:info': {
    request: void;
    response: { version: string; platform: string; isPackaged: boolean };
  };

  'tools:status': { request: void; response: ToolStatus };
  'tools:recheck': { request: void; response: ToolStatus };

  'settings:get': { request: void; response: AppSettings };
  'settings:update': { request: Partial<AppSettings>; response: AppSettings };

  /** 파일 선택 대화상자를 열고 선택된 파일을 추가한다. 취소 시 null */
  'jobs:pickFiles': { request: void; response: AddResult | null };
  /** 폴더 선택 대화상자를 열고 폴더 안의 영상 파일을 추가한다. 취소 시 null */
  'jobs:pickFolder': { request: { includeSubfolders: boolean }; response: AddResult | null };
  /** 드래그앤드롭 등으로 얻은 절대 경로를 추가한다 (파일·폴더 모두 허용) */
  'jobs:addPaths': {
    request: { paths: string[]; includeSubfolders: boolean };
    response: AddResult;
  };
  'jobs:list': { request: void; response: JobView[] };
  'jobs:updateSettings': {
    request: { id: string; settings: Partial<JobSettings> };
    response: JobView;
  };
  /** 같은 상태 그룹 안에서 순서를 한 칸 옮긴다 */
  'jobs:move': { request: { id: string; direction: 'up' | 'down' }; response: JobView[] };
  /** 분석이 끝난 작업(ready)을 실행 대기열(queued)로 넘긴다. ids 를 생략하면 전체 */
  'jobs:start': { request: { ids: string[] | null }; response: JobView[] };
  /** ready 상태로 되돌린다 (대기열에서 빼기) */
  'jobs:unqueue': { request: { id: string }; response: JobView };
  /** 현재 실행 중인 작업을 취소한다 */
  'jobs:cancel': { request: { id: string }; response: JobView };
  /** 실패·취소·중단·완료 작업을 처음부터 다시 분석한다 */
  'jobs:retry': { request: { id: string }; response: JobView };
  /** 샘플 기반 품질 추천을 계산한다 (준비됨 상태, 고품질·빠른 모드). 완료 시 추천 결과가 담긴 작업을 돌려준다. */
  'jobs:recommend': { request: { id: string }; response: JobView };
  /** 진행 중인 샘플 추천을 취소한다 */
  'jobs:cancelRecommend': { request: { id: string }; response: { cancelled: boolean } };
  /** 목록에서 작업 기록을 삭제한다. 원본과 결과 파일은 건드리지 않는다. */
  'jobs:remove': { request: { id: string }; response: { removed: boolean } };

  'queue:state': { request: void; response: QueueState };
  /** true 이면 현재 작업 완료 후 다음 작업을 시작하지 않는다 */
  'queue:setPaused': { request: { paused: boolean }; response: QueueState };

  'history:list': {
    request: { limit: number; offset: number };
    response: { items: JobView[]; total: number };
  };

  'shell:showInFolder': { request: { path: string }; response: { opened: boolean } };

  'logs:export': {
    request: { maskPaths: boolean };
    response: { path: string } | null;
  };

  // ----- 미디어 라이브러리 -----
  'library:roots.list': { request: void; response: LibraryRoot[] };
  /** 폴더 선택 대화상자를 열어 등록한다. 취소 시 null */
  'library:roots.add': { request: { includeSubfolders: boolean }; response: LibraryRoot | null };
  'library:roots.addPath': {
    request: { path: string; includeSubfolders: boolean };
    response: LibraryRoot;
  };
  /** 등록 해제. 파일은 건드리지 않고 항목·메타·캐시 기록만 지운다 */
  'library:roots.remove': { request: { id: string }; response: { removed: boolean } };
  'library:roots.reindex': { request: { id: string }; response: IndexingState };
  'library:indexing.state': { request: void; response: IndexingState };
  'library:indexing.cancel': { request: void; response: IndexingState };
  'library:tree': { request: { rootId: string }; response: LibraryTreeNode };
  'library:items.query': {
    request: LibraryQuery;
    response: { items: LibraryItem[]; total: number };
  };
  'library:item.get': { request: { id: string }; response: LibraryItem };
  'library:meta.set': {
    request: { id: string; rating?: number; label?: MediaLabel | null; note?: string | null };
    response: LibraryItem;
  };
  'library:tags.list': { request: void; response: { name: string; count: number }[] };
  'library:tags.set': { request: { id: string; tags: string[] }; response: LibraryItem };
  /** 썸네일 URL. 없으면 만들고(수 초 걸릴 수 있음), 만들 수 없으면 null */
  'library:thumb': { request: { id: string }; response: { url: string } | null };
  /** 영상 스크럽용 시점별 썸네일 URL 목록 (시간 순) */
  'library:scrub': {
    request: { id: string };
    response: { urls: string[]; timesSec: number[] };
  };
  /** 재생·표시용 소스 (전용 프로토콜 URL 과 재생 가능성 판정) */
  'library:source': { request: { ref: MediaRef }; response: MediaSource };
  /** 지정 시점 프레임(JPEG) URL */
  'library:frame': {
    request: { ref: MediaRef; timeSec: number };
    response: { url: string; timeSec: number };
  };
  /** 미리보기 프록시 생성 시작. 진행은 library:preview.progress 이벤트 */
  'library:proxy.create': { request: { id: string }; response: { previewId: string } };
  /** 현재 작업 설정으로 구간을 실제 인코딩하는 설정 미리보기 */
  'library:settingsPreview.create': {
    request: { jobId: string; startSec: number; durationSec: number };
    response: { previewId: string };
  };
  'library:preview.cancel': { request: { previewId: string }; response: { cancelled: boolean } };
  'library:previews.list': { request: { sourceKey: string }; response: PreviewAsset[] };
  'library:preview.remove': { request: { previewId: string }; response: { removed: boolean } };
  /** 선택 항목을 압축 대기열(작업 목록)에 추가 */
  'library:enqueue': { request: { ids: string[] }; response: AddResult };
  'library:duplicates': { request: void; response: DuplicateGroup[] };
  /** 그룹 항목의 SHA-256 을 계산해 동일 파일을 확정 */
  'library:duplicates.verify': {
    request: { ids: string[] };
    response: { hashes: Record<string, string> };
  };
  'library:cache.stats': { request: void; response: CacheStats };
  'library:cache.clear': { request: void; response: CacheStats };
  /** 라이브러리 영상의 구간을 새 파일로 자른다 (fast: 스트림 복사, exact: 재인코딩) */
  /** 여러 구간을 잘라 순서대로 한 파일로 합친다 (킹컷 구간 목록) */
  'library:cutRanges': {
    request: { id: string; ranges: { startSec: number; endSec: number }[]; mode: CutMode };
    response: LibraryCutResult;
  };
  /** 지정한 시점의 프레임을 PNG 로 저장한다 (킹플레이어 스크린샷) */
  'library:saveFrame': {
    request: { id: string; timeSec: number };
    response: { outputPath: string; width: number; height: number; sizeBytes: number };
  };
  /** 같은 이름의 자막 파일을 화면 표시용으로 읽는다 */
  'library:subtitles': {
    request: { id: string };
    response: { fileName: string; format: string; language: string | null; text: string }[];
  };
  /** 영상의 음성만 MP3 로 추출한다 */
  'library:extractAudio': { request: { id: string }; response: LibraryAudioResult };
  'library:cut': {
    request: { id: string; startSec: number; endSec: number; mode: CutMode };
    response: LibraryCutResult;
  };

  // ----- 이미지 편집 · 화면 캡처 (1.3.0) -----
  /** 이미지 열기 (경로 지정). 원본은 읽기만 한다 */
  'image:open': { request: { path: string }; response: ImageInfo };
  /** 라이브러리 이미지의 원본 해상도 기준 한 픽셀 RGB (컬러 피커) */
  'library:pixel': {
    request: { id: string; x: number; y: number };
    response: { r: number; g: number; b: number };
  };
  /** 파일 대화상자로 이미지 열기 */
  'image:pickOpen': { request: void; response: ImageInfo | null };
  /** 편집 연산을 적용한 미리보기 (축소본). 같은 경로의 이전 미리보기 생성은 취소된다 */
  'image:preview': {
    request: { path: string; ops: ImageEditOps; maxWidth: number };
    response: ImagePreview;
  };
  /** 전체 크기로 저장. 원본은 덮어쓰지 않으며 이름이 겹치면 번호를 붙인다 */
  'image:export': { request: ImageExportRequest; response: ImageExportResult };
  /** 저장 위치 선택 대화상자 */
  'image:pickSavePath': {
    request: { defaultName: string; format: Exclude<ImageExportFormat, 'keep'> };
    response: { path: string } | null;
  };
  'capture:sources': { request: void; response: CaptureSource[] };
  /** 화면·창 캡처 → PNG 저장 (사진 폴더 아래 'VideoSlim 캡처') */
  'capture:take': {
    request: { sourceId: string; delaySec: number; hideApp: boolean; options?: CaptureOptions };
    response: CaptureResult;
  };
  'capture:workspace': { request: CaptureCommand; response: CaptureWorkspace };

  // ----- 영상 편집기 (1.4.0) -----
  /** 뷰어: 이미지 또는 ZIP/CBZ 파일 고르기 */
  'viewer:pickFile': { request: void; response: { path: string } | null };
  /** 뷰어: 폴더 고르기 */
  'viewer:pickFolder': { request: void; response: { path: string } | null };
  /** 폴더 안 이미지 목록 (자연 정렬, 직계 파일만) */
  'viewer:listFolder': { request: { path: string }; response: { paths: string[] } };
  /** 압축 파일(ZIP, CBZ) 안 이미지 목록 */
  'archive:list': { request: { path: string }; response: { name: string; size: number }[] };
  /** 압축 파일 안 이미지 하나를 연다 (캐시에 풀어 토큰 URL 로 돌려준다) */
  'archive:open': {
    request: { path: string; name: string };
    response: { url: string; mime: string };
  };
  /** 라이브러리 영상의 키프레임 시각 목록 (킹컷 키프레임 단위 이동) */
  'library:keyframes': { request: { id: string }; response: { times: number[] } };
  /** 위치·촬영 정보를 뺀 사본 저장 (원본은 그대로) */
  'library:stripMetadata': {
    request: { id: string };
    response: { outputPath: string; sizeBytes: number; libraryItemId: string | null };
  };
  /** 창을 항상 위에 둔다 (킹플레이어 Ctrl+T) */
  'window:alwaysOnTop': { request: { on: boolean }; response: { on: boolean } };
  /** 편집 프로젝트를 .kcp 파일로 저장 */
  'edit:exportKcp': { request: { projectId: string }; response: { path: string } | null };
  /** .kcp 파일을 새 프로젝트로 가져오기 */
  'edit:importKcp': { request: void; response: { id: string; name: string } | null };
  'edit:projects.list': { request: void; response: EditProjectSummary[] };
  'edit:project.create': { request: { name: string }; response: EditProject };
  'edit:project.get': { request: { id: string }; response: EditProject };
  /** 프로젝트 전체를 저장한다 (자동 저장). 반환값은 저장된 상태 */
  'edit:project.save': { request: { project: EditProject }; response: EditProject };
  'edit:project.delete': { request: { id: string }; response: { removed: boolean } };
  /** 클립·음악·워터마크로 쓸 파일 정보 (ffprobe) */
  'edit:source.probe': { request: { path: string }; response: EditSourceInfo };
  /** 파일 대화상자로 미디어 선택 (여러 개) */
  'edit:pickMedia': {
    request: { kind: 'video' | 'audio' | 'image' };
    response: { paths: string[] } | null;
  };
  /** 원본 파일의 특정 시점 프레임 (효과 미적용) */
  'edit:frame': { request: { path: string; timeSec: number }; response: { url: string } };
  /** 실시간 미리보기용 영상·음성 재생 주소 */
  'edit:mediaUrl': { request: { path: string }; response: { url: string } };
  /** 자막 파일(SRT, WebVTT, ASS, SSA) 선택 후 글자 읽기 (2MB 이하, 읽기만 한다) */
  'edit:subtitle.read': {
    request: void;
    response: { fileName: string; format: 'srt' | 'webvtt' | 'ass' | 'ssa'; text: string } | null;
  };
  /** 디스크에 없는 원본 참조 목록 */
  'edit:missing': {
    request: { projectId: string };
    response: { role: 'clip' | 'track' | 'music' | 'watermark'; path: string; fileName: string }[];
  };
  /** 원본을 새 파일로 다시 연결 */
  'edit:relink': {
    request: { projectId: string; oldPath: string; newPath: string };
    response: { project: EditProject; warnings: string[] };
  };
  /** 무손실 합치기 가능 여부와 이유 */
  'edit:lossless.check': {
    request: { projectId: string };
    response: { ok: boolean; reasons: string[] };
  };
  /** 재인코딩 없이 합치기. 진행은 edit:render.progress 이벤트 */
  'edit:lossless.merge': {
    request: { projectId: string; target: ImageExportTarget | null };
    response: { renderId: string };
  };
  /** 오디오 파형 피크 (0~100, 초당 peaksPerSec 개). 음성이 없으면 빈 배열 */
  'edit:waveform': {
    request: { path: string };
    response: { peaksPerSec: number; peaks: number[] };
  };
  /** 렌더 시작. 진행은 edit:render.progress 이벤트 */
  'edit:render': {
    request: {
      projectId: string;
      mode: EditRenderMode;
      expectedRevision?: string;
      target: ImageExportTarget | null;
      range?: { startSec: number; endSec: number } | null;
    };
    response: { renderId: string };
  };
  'edit:render.cancel': { request: { renderId: string }; response: { cancelled: boolean } };
  'edit:pickExportPath': {
    request: { defaultName: string; ext: string };
    response: { path: string } | null;
  };
}

/** 메인 → 렌더러 푸시 이벤트 */
export interface EventContract {
  'capture:completed': string;
  'capture:requested': void;
  'cinema:import.changed': CinemaImportState;
  'nas:files.changed': NasFileTask;
  'auth:changed': AuthStatus;
  'player:changed': PlayerStatus;
  'native:changed': NativePlayerStatus;
  'job:changed': JobView;
  'job:removed': { id: string };
  'queue:changed': QueueState;
  'tools:changed': ToolStatus;
  'library:indexing': IndexingState;
  'library:item.changed': LibraryItem;
  'library:preview.progress': PreviewProgress;
  'edit:render.progress': EditRenderProgress;
}

export type InvokeChannel = keyof InvokeContract;
export type EventChannel = keyof EventContract;

/** 실패 응답 래퍼. 메인은 예외를 이 형태로 직렬화해 돌려준다. */
export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: AppErrorPayload };

/** 렌더러에 노출되는 API 형태 (preload 가 구현) */
export interface VideoSlimApi {
  invoke<C extends InvokeChannel>(
    channel: C,
    ...args: InvokeContract[C]['request'] extends void ? [] : [InvokeContract[C]['request']]
  ): Promise<InvokeContract[C]['response']>;
  on<E extends EventChannel>(channel: E, listener: (payload: EventContract[E]) => void): () => void;
  /** 드롭된 File 객체의 실제 로컬 경로 (Electron 32+ 에서는 File.path 대신 사용) */
  getPathForFile(file: File): string;
  platform: string;
}

export const CHANNEL_NAMES = {
  invoke: [
    'plex:status',
    'plex:configure',
    'plex:sections',
    'plex:list',
    'plex:poster',
    'plex:play',
    'plex:watched',
    'translator:status',
    'translator:configure',
    'translator:translate',
    'player:dualCaption',
    'subtitles:online.status',
    'subtitles:online.configure',
    'subtitles:online.search',
    'subtitles:online.download',
    'subtitles:online.apply',
    'subtitles:online.saved',
    'subtitles:online.saveSidecar',
    'cinema:import.start',
    'cinema:import.cancel',
    'cinema:import.status',
    'cinema:nas.add',
    'cinema:query',
    'cinema:get',
    'cinema:save',
    'cinema:flags',
    'cinema:sidecar',
    'cinema:poster',
    'cinema:provider.status',
    'cinema:provider.configure',
    'cinema:search',
    'cinema:match',
    'cinema:play',
    'cinema:sync',
    'audioEdit:open',
    'audioEdit:nas.open',
    'audioEdit:waveform',
    'audioEdit:preview',
    'audioEdit:export',
    'audioEdit:status',
    'audioEdit:cancel',
    'player:dsp',
    'music:folder',
    'music:nasFolder',
    'music:cancel',
    'music:pick',
    'music:nas',
    'music:native',
    'online:browser',
    'youtube:openExternal',
    'youtube:openMusic',
    'youtube:clipboardUrl',
    'auth:status',
    'auth:unlock',
    'auth:lock',
    'auth:configure',
    'auth:disable',
    'nas:list',
    'nas:directory',
    'nas:files.start',
    'nas:files.tasks',
    'nas:files.cancel',
    'nas:files.trash',
    'nas:files.upload',
    'nas:files.download',
    'nas:files.copyPath',
    'nas:files.explorer',
    'nas:credentials.status',
    'nas:credentials.save',
    'nas:credentials.remove',
    'nas:save',
    'nas:remove',
    'nas:browse',
    'nas:play',
    'nas:explorer',
    'nas:addLibrary',
    'player:status',
    'player:open',
    'player:command',
    'player:close',
    'native:status',
    'native:open',
    'native:stop',
    'app:info',
    'tools:status',
    'tools:recheck',
    'settings:get',
    'settings:update',
    'jobs:pickFiles',
    'jobs:pickFolder',
    'jobs:addPaths',
    'jobs:list',
    'jobs:updateSettings',
    'jobs:move',
    'jobs:start',
    'jobs:unqueue',
    'jobs:cancel',
    'jobs:retry',
    'jobs:remove',
    'jobs:recommend',
    'jobs:cancelRecommend',
    'queue:state',
    'queue:setPaused',
    'history:list',
    'shell:showInFolder',
    'logs:export',
    'library:roots.list',
    'library:roots.add',
    'library:roots.addPath',
    'library:roots.remove',
    'library:roots.reindex',
    'library:indexing.state',
    'library:indexing.cancel',
    'library:tree',
    'library:items.query',
    'library:item.get',
    'library:meta.set',
    'library:tags.list',
    'library:tags.set',
    'library:thumb',
    'library:scrub',
    'library:source',
    'library:frame',
    'library:proxy.create',
    'library:settingsPreview.create',
    'library:preview.cancel',
    'library:previews.list',
    'library:preview.remove',
    'library:enqueue',
    'library:duplicates',
    'library:duplicates.verify',
    'library:cache.stats',
    'library:cache.clear',
    'library:cut',
    'library:extractAudio',
    'library:cutRanges',
    'library:saveFrame',
    'library:subtitles',
    'library:pixel',
    'viewer:pickFile',
    'viewer:pickFolder',
    'viewer:listFolder',
    'archive:list',
    'archive:open',
    'library:keyframes',
    'library:stripMetadata',
    'window:alwaysOnTop',
    'edit:exportKcp',
    'edit:importKcp',
    'image:open',
    'image:pickOpen',
    'image:preview',
    'image:export',
    'image:pickSavePath',
    'capture:sources',
    'capture:take',
    'capture:workspace',
    'edit:projects.list',
    'edit:project.create',
    'edit:project.get',
    'edit:project.save',
    'edit:project.delete',
    'edit:source.probe',
    'edit:pickMedia',
    'edit:frame',
    'edit:mediaUrl',
    'edit:lossless.check',
    'edit:missing',
    'edit:subtitle.read',
    'edit:relink',
    'edit:lossless.merge',
    'edit:waveform',
    'edit:render',
    'edit:render.cancel',
    'edit:pickExportPath',
  ] satisfies InvokeChannel[],
  events: [
    'capture:completed',
    'capture:requested',
    'cinema:import.changed',
    'nas:files.changed',
    'auth:changed',
    'player:changed',
    'native:changed',
    'job:changed',
    'job:removed',
    'queue:changed',
    'tools:changed',
    'library:indexing',
    'library:item.changed',
    'library:preview.progress',
    'edit:render.progress',
  ] satisfies EventChannel[],
} as const;

/** 메뉴·테스트 등에서 참조하기 위한 모드 표시 이름 */
export const MODE_LABELS: Readonly<Record<CompressionMode, string>> = {
  copy: '원본 유지',
  quality: '고품질 자동',
  fast: '빠른 압축',
  target: '목표 용량',
};
