import { useState, type ReactNode } from 'react';
import { ViewingFocusContext } from './ViewingFocus';
import { useAppStore } from '../hooks/useAppStore';
import { Icon } from '../design-system/Icon';
import { WORKSPACES, WORKSPACE_GROUPS, WORKSPACE_LIST, type WorkspaceId } from './workspaces';

export function AppShell({
  active,
  collapsed,
  navigating,
  onNavigate,
  onToggle,
  children,
  onLock,
  statusOverride,
}: {
  active: WorkspaceId;
  collapsed: boolean;
  navigating: boolean;
  onNavigate: (id: WorkspaceId) => void;
  onToggle: () => void;
  children: ReactNode;
  onLock?: () => void;
  statusOverride?: { toolLabel: string; activityLabel: string };
}): ReactNode {
  const [focusedWorkspace, setFocusedWorkspace] = useState<WorkspaceId | null>(null);
  const focused = focusedWorkspace === active;
  const { queue, indexing, tools, jobs } = useAppStore();
  const workspace = WORKSPACES[active];
  const group = WORKSPACE_GROUPS.find((item) => item.id === workspace.group);
  const waiting = jobs.filter((job) => job.status === 'queued').length;
  return (
    <ViewingFocusContext.Provider
      value={{ focused, setFocused: (value) => setFocusedWorkspace(value ? active : null) }}
    >
      <div
        className={`app-shell ${focused ? 'is-viewing-focus' : ''} ${collapsed ? 'is-collapsed' : ''}`}
      >
        <a className="skip-link" href="#workspace-content">
          작업 공간으로 건너뛰기
        </a>
        <aside className="app-sidebar" aria-label="앱 탐색">
          <div className="app-brand">
            <span className="brand-symbol">
              <Icon name="player" size={20} />
            </span>
            <div className="brand-wordmark">
              <strong>VideoSlim</strong>
              <span>DESKTOP STUDIO</span>
            </div>
          </div>
          <nav aria-label="주 메뉴" className="workspace-navigation">
            {WORKSPACE_GROUPS.map((section) => (
              <div className={`navigation-group group-${section.id}`} key={section.id}>
                <p className="navigation-group-label">{section.label}</p>
                {WORKSPACE_LIST.filter((item) => item.group === section.id).map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    className="navigation-item"
                    aria-label={item.label}
                    title={item.label}
                    aria-current={active === item.id ? 'page' : undefined}
                    disabled={navigating}
                    onClick={() => onNavigate(item.id)}
                  >
                    <Icon name={item.icon} />
                    <span className="navigation-label">{item.label}</span>
                    {item.id === 'jobs' && waiting > 0 && (
                      <span className="navigation-count" aria-hidden="true">
                        {waiting}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            ))}
          </nav>
          <div className="sidebar-bottom">
            <button
              className="sidebar-collapse"
              type="button"
              onClick={onToggle}
              aria-label={collapsed ? '탐색 메뉴 펼치기' : '탐색 메뉴 접기'}
              aria-expanded={!collapsed}
              title={collapsed ? '탐색 메뉴 펼치기' : '탐색 메뉴 접기'}
            >
              <Icon name={collapsed ? 'expand' : 'collapse'} />
              <span className="navigation-label">메뉴 접기</span>
            </button>
          </div>
        </aside>
        <div className="app-body">
          <header className="workspace-topbar">
            <div className="workspace-location">
              <span>{group?.label}</span>
              <span className="breadcrumb-divider" aria-hidden="true">
                /
              </span>
              <strong>{workspace.title}</strong>
            </div>
            {onLock && (
              <button
                type="button"
                className="ui-button ui-button-ghost ml-auto mr-3"
                onClick={onLock}
              >
                잠금
              </button>
            )}
            <span className="workspace-assurance">
              <Icon name="check" size={14} />
              원본 보존
            </span>
          </header>
          <main
            id="workspace-content"
            className="workspace-content"
            tabIndex={-1}
            aria-label={workspace.title}
            aria-busy={navigating}
          >
            {children}
          </main>
          <footer className="app-statusbar">
            <span className={`status-indicator ${tools && !tools.ready ? 'status-warning' : ''}`}>
              <span className="status-dot" />
              {statusOverride?.toolLabel ??
                (tools
                  ? tools.ready
                    ? '미디어 도구 준비됨'
                    : '미디어 도구 확인 필요'
                  : '미디어 도구 확인 중')}
            </span>
            <span className="statusbar-activity">
              {statusOverride?.activityLabel ??
                (indexing.running
                  ? `라이브러리 분석 ${indexing.processed} / ${indexing.total}`
                  : queue.runningJobId
                    ? '영상 처리 중'
                    : queue.paused
                      ? '대기열 일시정지'
                      : waiting > 0
                        ? `대기 중인 작업 ${waiting}개`
                        : '대기 중')}
            </span>
            <span className="statusbar-local">로컬 처리</span>
          </footer>
        </div>
      </div>
    </ViewingFocusContext.Provider>
  );
}
