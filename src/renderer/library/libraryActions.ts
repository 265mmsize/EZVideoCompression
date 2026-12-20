import type { CaptureOptions, CaptureCommand } from '../../shared/capture';
/**
 * 라이브러리 화면의 IPC 호출 래퍼. 실패는 상단 알림으로 보여주고 undefined 를 돌려준다.
 */
import { call, RendererError } from '../api';
import { errorText, notify, refreshJobs } from '../stores/appStore';
import type {
  CutMode,
  EditProject,
  EditRenderMode,
  ImageEditOps,
  ImageExportRequest,
  ImageExportTarget,
  LibraryItem,
  LibraryQuery,
  MediaLabel,
  MediaRef,
  MediaSource,
} from '../../shared/types/domain';

async function run<T>(
  label: string,
  fn: () => Promise<T>,
  quietCancelled = false,
): Promise<T | undefined> {
  try {
    return await fn();
  } catch (err) {
    if (
      quietCancelled &&
      err instanceof RendererError &&
      ['CANCELLED', 'AUTH_REQUIRED'].includes(err.code)
    )
      return undefined;
    notify('error', `${label} 실패: ${errorText(err)}`);
    return undefined;
  }
}

export const libraryApi = {
  listRoots: () => run('폴더 목록', () => call('library:roots.list')),
  addRoot: (includeSubfolders: boolean) =>
    run('폴더 등록', () => call('library:roots.add', { includeSubfolders })),
  addRootPath: (path: string, includeSubfolders: boolean) =>
    run('폴더 등록', () => call('library:roots.addPath', { path, includeSubfolders })),
  removeRoot: (id: string) => run('폴더 등록 해제', () => call('library:roots.remove', { id })),
  reindex: (id: string) => run('다시 인덱싱', () => call('library:roots.reindex', { id })),
  cancelIndexing: () => run('인덱싱 취소', () => call('library:indexing.cancel')),
  tree: (rootId: string) => run('폴더 트리', () => call('library:tree', { rootId })),
  query: (q: LibraryQuery) => run('목록 조회', () => call('library:items.query', q)),
  get: (id: string) => run('항목 조회', () => call('library:item.get', { id })),
  setMeta: (
    id: string,
    patch: { rating?: number; label?: MediaLabel | null; note?: string | null },
  ) => run('메타 저장', () => call('library:meta.set', { id, ...patch })),
  tags: () => run('태그 목록', () => call('library:tags.list')),
  setTags: (id: string, tags: string[]) =>
    run('태그 저장', () => call('library:tags.set', { id, tags })),
  /** 썸네일은 실패해도 알림을 띄우지 않는다 (목록에 조용히 빈 칸으로 둔다) */
  thumb: async (id: string): Promise<string | null> => {
    try {
      return (await call('library:thumb', { id }))?.url ?? null;
    } catch {
      return null;
    }
  },
  scrub: async (id: string): Promise<{ urls: string[]; timesSec: number[] }> => {
    try {
      return await call('library:scrub', { id });
    } catch {
      return { urls: [], timesSec: [] };
    }
  },
  source: (ref: MediaRef): Promise<MediaSource | undefined> =>
    run('미디어 열기', () => call('library:source', { ref })),
  frame: (ref: MediaRef, timeSec: number) =>
    run('프레임 추출', () => call('library:frame', { ref, timeSec })),
  createProxy: (id: string) => run('변환본 생성', () => call('library:proxy.create', { id })),
  createSettingsPreview: (jobId: string, startSec: number, durationSec: number) =>
    run('설정 미리보기', () =>
      call('library:settingsPreview.create', { jobId, startSec, durationSec }),
    ),
  cancelPreview: (previewId: string) =>
    run('미리보기 취소', () => call('library:preview.cancel', { previewId })),
  previews: (sourceKey: string) =>
    run('미리보기 목록', () => call('library:previews.list', { sourceKey })),
  removePreview: (previewId: string) =>
    run('미리보기 삭제', () => call('library:preview.remove', { previewId })),
  enqueue: async (ids: string[]): Promise<void> => {
    const res = await run('대기열에 추가', () => call('library:enqueue', { ids }));
    if (res) {
      notify(
        res.added.length > 0 ? 'info' : 'error',
        `${String(res.added.length)}개를 작업 목록에 추가했습니다${res.skipped.length > 0 ? `, ${String(res.skipped.length)}개 건너뜀` : ''}`,
      );
      await refreshJobs();
    }
  },
  duplicates: () => run('중복 찾기', () => call('library:duplicates')),
  verifyDuplicates: (ids: string[]) =>
    run('해시 확인', () => call('library:duplicates.verify', { ids })),
  cacheStats: () => run('캐시 상태', () => call('library:cache.stats')),
  clearCache: () => run('캐시 비우기', () => call('library:cache.clear')),
  showInFolder: (path: string) => run('폴더 열기', () => call('shell:showInFolder', { path })),

  // ----- 이미지 편집 · 화면 캡처 -----
  // ----- 뷰어 (킹뷰) -----
  viewerPickFile: () => run('파일 열기', () => call('viewer:pickFile')),
  viewerPickFolder: () => run('폴더 열기', () => call('viewer:pickFolder')),
  viewerListFolder: (path: string) => run('폴더 목록', () => call('viewer:listFolder', { path })),
  archiveList: (path: string) => run('압축 파일 열기', () => call('archive:list', { path })),
  archiveOpen: (path: string, name: string) =>
    run('압축 안 이미지', () => call('archive:open', { path, name })),
  // ----- 킹컷·킹플레이어 추가 -----
  keyframes: async (id: string): Promise<number[]> => {
    try {
      return (await call('library:keyframes', { id })).times;
    } catch {
      return [];
    }
  },
  stripMetadata: (id: string) => run('위치 정보 제거', () => call('library:stripMetadata', { id })),
  setAlwaysOnTop: (on: boolean) => run('항상 위', () => call('window:alwaysOnTop', { on })),
  exportKcp: (projectId: string) =>
    run('프로젝트 저장', () => call('edit:exportKcp', { projectId })),
  importKcp: () => run('프로젝트 열기', () => call('edit:importKcp')),
  extractAudio: (id: string) => run('음성 추출', () => call('library:extractAudio', { id })),
  cut: (id: string, startSec: number, endSec: number, mode: CutMode) =>
    run('구간 저장', () => call('library:cut', { id, startSec, endSec, mode })),
  cutRanges: (id: string, ranges: { startSec: number; endSec: number }[], mode: CutMode) =>
    run('구간 저장', () => call('library:cutRanges', { id, ranges, mode })),
  saveFrame: (id: string, timeSec: number) =>
    run('스크린샷 저장', () => call('library:saveFrame', { id, timeSec })),
  subtitles: async (id: string) => {
    try {
      return await call('library:subtitles', { id });
    } catch {
      return [];
    }
  },
  pixel: async (id: string, x: number, y: number) => {
    try {
      return await call('library:pixel', { id, x, y });
    } catch (err) {
      notify('error', `색 읽기 실패: ${errorText(err)}`);
      return null;
    }
  },
  imageOpen: (path: string) => run('이미지 열기', () => call('image:open', { path })),
  imagePickOpen: () => run('이미지 열기', () => call('image:pickOpen')),
  /** 미리보기는 새 요청으로 취소될 수 있으므로 알림 없이 undefined 를 돌려준다 */
  imagePreview: async (path: string, ops: ImageEditOps, maxWidth: number) => {
    try {
      return await call('image:preview', { path, ops, maxWidth });
    } catch (err) {
      if ((err as { code?: string }).code === 'CANCELLED') return undefined;
      notify('error', `미리보기 실패: ${errorText(err)}`);
      return undefined;
    }
  },
  imageExport: (req: ImageExportRequest) => run('이미지 저장', () => call('image:export', req)),
  imagePickSavePath: (defaultName: string, format: 'jpeg' | 'png' | 'webp' | 'bmp' | 'gif') =>
    run('저장 위치 선택', () => call('image:pickSavePath', { defaultName, format })),
  // ----- 영상 편집기 -----
  editProjects: () => run('프로젝트 목록', () => call('edit:projects.list')),
  editCreate: (name: string) => run('프로젝트 만들기', () => call('edit:project.create', { name })),
  editGet: (id: string) => run('프로젝트 열기', () => call('edit:project.get', { id })),
  editSave: (project: EditProject) =>
    run('프로젝트 저장', () => call('edit:project.save', { project })),
  editDelete: (id: string) => run('프로젝트 삭제', () => call('edit:project.delete', { id })),
  editProbe: (path: string) => run('파일 확인', () => call('edit:source.probe', { path })),
  editPickMedia: (kind: 'video' | 'audio' | 'image') =>
    run('파일 선택', () => call('edit:pickMedia', { kind })),
  editReadSubtitle: () => run('자막 파일 읽기', () => call('edit:subtitle.read')),
  editMissing: async (projectId: string) =>
    (await run('원본 확인', () => call('edit:missing', { projectId }))) ?? [],
  editRelink: (projectId: string, oldPath: string, newPath: string) =>
    run('원본 다시 연결', () => call('edit:relink', { projectId, oldPath, newPath })),
  editLosslessCheck: (projectId: string) =>
    run('무손실 합치기 확인', () => call('edit:lossless.check', { projectId })),
  editLosslessMerge: (projectId: string, target: ImageExportTarget | null) =>
    run('무손실 합치기', () => call('edit:lossless.merge', { projectId, target })),
  /** 오디오 파형 피크. 실패하면 null */
  editWaveform: async (path: string): Promise<{ peaksPerSec: number; peaks: number[] } | null> => {
    try {
      return await call('edit:waveform', { path });
    } catch {
      return null;
    }
  },
  /** 실시간 미리보기용 재생 주소. 실패하면 null */
  editMediaUrl: async (path: string): Promise<string | null> => {
    try {
      return (await call('edit:mediaUrl', { path })).url;
    } catch {
      return null;
    }
  },
  editFrame: async (path: string, timeSec: number): Promise<string | null> => {
    try {
      return (await call('edit:frame', { path, timeSec })).url;
    } catch {
      return null;
    }
  },
  editRender: (
    projectId: string,
    mode: EditRenderMode,
    target: ImageExportTarget | null,
    range: { startSec: number; endSec: number } | null = null,
    expectedRevision?: string,
  ) =>
    run('렌더 시작', () =>
      call('edit:render', { projectId, mode, target, range, expectedRevision }),
    ),
  editRenderCancel: (renderId: string) =>
    run('렌더 취소', () => call('edit:render.cancel', { renderId })),
  editPickExportPath: (defaultName: string, ext: 'mp4' | 'mkv') =>
    run('내보내기 위치', () => call('edit:pickExportPath', { defaultName, ext })),
  captureWorkspace: (command: CaptureCommand) =>
    run('캡처 작업', () => call('capture:workspace', command), true),
  captureSources: () => run('캡처 대상 목록', () => call('capture:sources')),
  captureTake: (sourceId: string, delaySec: number, hideApp: boolean, options?: CaptureOptions) =>
    run('화면 캡처', () => call('capture:take', { sourceId, delaySec, hideApp, options }), true),
};

export type ItemPatch = Partial<Pick<LibraryItem, 'rating' | 'label' | 'note'>>;

export const LABEL_COLORS: Record<MediaLabel, string> = {
  red: '#e5484d',
  orange: '#f76b15',
  yellow: '#ffc53d',
  green: '#30a46c',
  blue: '#3e63dd',
  purple: '#8e4ec6',
};

export const LABEL_NAMES: Record<MediaLabel, string> = {
  red: '빨강',
  orange: '주황',
  yellow: '노랑',
  green: '초록',
  blue: '파랑',
  purple: '보라',
};
