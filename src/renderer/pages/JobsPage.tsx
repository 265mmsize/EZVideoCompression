import { useState, type DragEvent, type ReactNode } from 'react';
import { useAppStore } from '../hooks/useAppStore';
import { JobTable } from '../components/JobTable';
import { JobDetail } from '../components/JobDetail';
import { Button } from '../components/ui';
import { addDropped, addFiles, addFolder, setPaused, startQueue } from '../actions';
import { pathOf } from '../api';
import { PageHeader } from '../design-system/PageHeader';
import { Icon } from '../design-system/Icon';

export function JobsPage(): ReactNode {
  const { jobs, queue, settings } = useAppStore();
  const [includeSub, setIncludeSub] = useState<boolean>(
    settings?.includeSubfoldersDefault ?? false,
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const selected = jobs.find((j) => j.id === selectedId) ?? null;
  const readyCount = jobs.filter(
    (j) => j.status === 'ready' && j.analysis?.support !== 'blocked',
  ).length;
  const queuedCount = jobs.filter((j) => j.status === 'queued').length;

  const onDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    setDragging(false);
    const paths: string[] = [];
    for (const f of Array.from(e.dataTransfer.files)) {
      try {
        paths.push(pathOf(f));
      } catch {
        // 경로를 얻을 수 없는 항목은 건너뛴다
      }
    }
    if (paths.length > 0) void addDropped(paths, includeSub);
  };

  return (
    <div className="jobs-workspace">
      <PageHeader title="영상 압축" description="원본을 보존하면서, 더 가벼운 영상으로." />
      <div className="jobs-toolbar">
        <div className="jobs-toolbar-actions">
          <Button variant="primary" onClick={() => void addFiles()}>
            <Icon name="plus" size={16} />
            파일 추가
          </Button>
          <Button variant="secondary" onClick={() => void addFolder(includeSub)}>
            폴더 추가
          </Button>
          <details className="quiet-details">
            <summary>가져오기 옵션</summary>
            <label className="flex items-center gap-1 text-sm">
              <input
                type="checkbox"
                checked={includeSub}
                onChange={(e) => setIncludeSub(e.target.checked)}
              />
              하위 폴더 포함
            </label>
          </details>
        </div>
        {(jobs.length > 0 || queue.paused) && (
          <div className="jobs-toolbar-actions">
            <Button onClick={() => void startQueue(null)} disabled={readyCount === 0}>
              준비된 작업 대기열에 넣기 ({readyCount})
            </Button>
            <Button onClick={() => void setPaused(!queue.paused)}>
              {queue.paused ? '대기열 재개' : '다음 작업부터 중지'}
            </Button>
          </div>
        )}
      </div>
      {jobs.length > 0 && (
        <div className="jobs-summary">
          <span>
            전체 <strong>{jobs.length}</strong>
          </span>
          <span>
            준비됨 <strong>{readyCount}</strong>
          </span>
          <span>
            대기 <strong>{queuedCount}</strong>
          </span>
        </div>
      )}
      {jobs.length === 0 ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`jobs-drop-target ${dragging ? 'is-dragging' : ''}`}
          aria-label="영상 끌어다 놓는 영역"
        >
          <Icon name="folder" size={30} />
          <h2>첫 번째 영상을 추가하세요</h2>
          <p>파일이나 폴더를 이곳에 끌어다 놓거나, 위의 파일 추가를 선택하세요.</p>
          <small>원본 파일은 수정되지 않습니다.</small>
        </div>
      ) : (
        <div
          className={`jobs-content ${dragging ? 'is-dragging' : ''}`}
          aria-label="영상 끌어다 놓는 영역"
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          <div className="min-w-0 flex-1 overflow-auto">
            <JobTable jobs={jobs} selectedId={selectedId} onSelect={setSelectedId} />
          </div>
          {selected && (
            <JobDetail key={selected.id} job={selected} onClose={() => setSelectedId(null)} />
          )}
        </div>
      )}
    </div>
  );
}
