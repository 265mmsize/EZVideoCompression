import type { IconName } from '../design-system/icons';

export const WORKSPACE_GROUPS = [
  { id: 'collection', label: '보관함' },
  { id: 'watch', label: '감상' },
  { id: 'create', label: '제작' },
  { id: 'manage', label: '관리' },
] as const;
type GroupId = (typeof WORKSPACE_GROUPS)[number]['id'];
interface WorkspaceDefinition {
  label: string;
  title: string;
  group: GroupId;
  icon: IconName;
  description: string;
}

/** Stable IDs are persisted; display names and ordering can evolve independently. */
export const WORKSPACES = {
  library: {
    label: '라이브러리',
    title: '미디어 라이브러리',
    group: 'collection',
    icon: 'library',
    description: '영상과 이미지를 한곳에서 정리하세요.',
  },
  nas: {
    label: 'NAS',
    title: '네트워크 보관함',
    group: 'collection',
    icon: 'nas',
    description: '내부망의 공유 폴더를 연결합니다.',
  },
  player: {
    label: '플레이어',
    title: '미디어 플레이어',
    group: 'watch',
    icon: 'player',
    description: '영상과 소리에 집중하는 시간.',
  },
  viewer: {
    label: '킹뷰',
    title: '이미지 뷰어',
    group: 'watch',
    icon: 'viewer',
    description: '이미지와 만화를 편안하게 감상하세요.',
  },
  online: {
    label: '온라인 OTT',
    title: '온라인 OTT',
    group: 'watch',
    icon: 'youtube',
    description: '공식 스트리밍 사이트를 앱 안에서 탐색합니다.',
  },
  youtube: {
    label: '뮤직',
    title: '뮤직',
    group: 'watch',
    icon: 'youtube',
    description: 'YouTube Music, 음악 파일과 온라인 라디오.',
  },
  jobs: {
    label: '작업 목록',
    title: '영상 압축',
    group: 'create',
    icon: 'jobs',
    description: '원본을 보존하면서 용량을 줄입니다.',
  },
  video: {
    label: '영상 편집',
    title: '영상 편집',
    group: 'create',
    icon: 'video',
    description: '클립을 연결하고 필요한 장면을 완성하세요.',
  },
  audio: {
    label: '오디오 편집',
    title: '오디오 편집',
    group: 'create',
    icon: 'editor',
    description: '파형에서 구간을 편집하고 새 오디오 파일로 저장합니다.',
  },
  editor: {
    label: '이미지 편집',
    title: '이미지 편집',
    group: 'create',
    icon: 'editor',
    description: '한 장의 이미지를 다듬는 작업 공간.',
  },
  compare: {
    label: '비교',
    title: '결과 비교',
    group: 'create',
    icon: 'compare',
    description: '원본과 결과의 차이를 확인하세요.',
  },
  history: {
    label: '이력',
    title: '작업 이력',
    group: 'manage',
    icon: 'history',
    description: '완료된 작업과 결과를 다시 확인합니다.',
  },
  settings: {
    label: '설정',
    title: '환경설정',
    group: 'manage',
    icon: 'settings',
    description: '나에게 맞는 작업 환경을 구성하세요.',
  },
} as const satisfies Record<string, WorkspaceDefinition>;
export type WorkspaceId = keyof typeof WORKSPACES;
export const WORKSPACE_LIST = (Object.keys(WORKSPACES) as WorkspaceId[]).map((id) => ({
  id,
  ...WORKSPACES[id],
}));
export function isWorkspaceId(value: unknown): value is WorkspaceId {
  return typeof value === 'string' && Object.hasOwn(WORKSPACES, value);
}

export interface WorkspacePreferences {
  active: WorkspaceId;
  collapsed: boolean;
}
export const DEFAULT_WORKSPACE: WorkspacePreferences = { active: 'jobs', collapsed: false };
const STORAGE_KEY = 'videoslim.workspace.v1';
export function parseWorkspacePreferences(raw: string | null): WorkspacePreferences {
  try {
    const value: unknown = JSON.parse(raw ?? 'null');
    if (!value || typeof value !== 'object') return { ...DEFAULT_WORKSPACE };
    const data = value as Record<string, unknown>;
    return {
      active: isWorkspaceId(data.active) ? data.active : 'jobs',
      collapsed: data.collapsed === true,
    };
  } catch {
    return { ...DEFAULT_WORKSPACE };
  }
}
export function readWorkspacePreferences(): WorkspacePreferences {
  try {
    return parseWorkspacePreferences(localStorage.getItem(STORAGE_KEY));
  } catch {
    return { ...DEFAULT_WORKSPACE };
  }
}
export function saveWorkspacePreferences(value: WorkspacePreferences): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    /* Navigation remains usable if storage is unavailable. */
  }
}
