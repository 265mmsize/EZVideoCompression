import type { ReactNode } from 'react';
import type { JobView } from '../../shared/types/domain';
import { MODE_LABELS } from '../../shared/contracts/ipc';
import { formatBytes, formatDuration, formatEta, formatPercent, formatSavings } from '../format';
import { Button, ProgressBar, StatusBadge } from './ui';
import { Icon } from '../design-system/Icon';
import { cancelJob, moveJob, removeJob, retryJob, startQueue, unqueueJob } from '../actions';

interface Props {
  jobs: JobView[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

const BUSY = new Set(['encoding', 'validating', 'cancelling']);

export function JobTable({ jobs, selectedId, onSelect }: Props): ReactNode {
  return (
    <div className="overflow-x-auto rounded-lg border border-[var(--c-border)] bg-[var(--c-surface)]">
      <table className="w-full min-w-[760px] border-collapse text-left text-sm">
        <caption className="sr-only">영상 작업 목록</caption>
        <thead className="bg-[var(--c-surface-2)] text-[var(--c-muted)]">
          <tr>
            <th scope="col" className="px-3 py-2">
              파일명
            </th>
            <th scope="col" className="px-3 py-2">
              원본 크기
            </th>
            <th scope="col" className="px-3 py-2">
              예상 크기
            </th>
            <th scope="col" className="px-3 py-2">
              상태
            </th>
            <th scope="col" className="px-3 py-2">
              결과 크기
            </th>
            <th scope="col" className="px-3 py-2">
              <span className="sr-only">작업</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {jobs.length === 0 && (
            <tr>
              <td colSpan={6} className="px-3 py-10 text-center text-[var(--c-muted)]">
                파일을 추가하거나 여기에 영상을 끌어다 놓으세요.
              </td>
            </tr>
          )}
          {jobs.map((job) => (
            <JobRow key={job.id} job={job} selected={job.id === selectedId} onSelect={onSelect} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function JobRow({
  job,
  selected,
  onSelect,
}: {
  job: JobView;
  selected: boolean;
  onSelect: (id: string) => void;
}): ReactNode {
  const probe = job.probe;
  const primary = job.analysis?.primaryVideoIndex;
  const video = probe?.streams.find((s) => s.index === primary);
  const res = video?.width && video.height ? `${String(video.width)}×${String(video.height)}` : '-';
  const codec = video?.codecName ?? '-';
  const expected = job.analysis?.expected;
  const expectedText =
    expected?.kind === 'unknown'
      ? '알 수 없음'
      : expected?.maxBytes
        ? `≤ ${formatBytes(expected.maxBytes)}`
        : expected?.minBytes
          ? formatBytes(expected.minBytes)
          : '-';
  const estimate = job.analysis?.expected.kind === 'estimated' ? '(추정)' : '';
  const busy = BUSY.has(job.status);

  return (
    <tr
      className={`border-t border-[var(--c-border)] ${selected ? 'bg-[var(--c-surface-2)]' : ''}`}
      aria-selected={selected}
    >
      <td className="px-3 py-3">
        <button
          type="button"
          onClick={() => onSelect(job.id)}
          className="max-w-[220px] truncate text-left font-medium text-[var(--c-text)] underline-offset-2 hover:text-[var(--c-accent)] hover:underline"
          title={job.inputPath}
        >
          {job.fileName}
        </button>
        {job.queuePosition > 0 && (
          <span className="ml-2 text-xs text-[var(--c-muted)]">#{job.queuePosition}</span>
        )}
        <div className="mt-1 text-xs text-[var(--c-muted)]">
          {formatDuration(probe?.durationSec.value ?? null)} · {res} · {codec}
        </div>
      </td>
      <td className="whitespace-nowrap px-3 py-3 tabular-nums">
        {formatBytes(job.inputSizeBytes)}
      </td>
      <td className="px-3 py-3 tabular-nums">
        {expectedText} {estimate}
        <div className="mt-1 text-xs text-[var(--c-muted)]">{MODE_LABELS[job.settings.mode]}</div>
      </td>
      <td className="w-44 px-3 py-3">
        <StatusBadge status={job.status} />
        {busy && (
          <div className="mt-2 space-y-1">
            <ProgressBar ratio={job.progress.ratio} label={`${job.fileName} 진행률`} />
            <div
              className="text-xs text-[var(--c-muted)]"
              title={
                job.progress.ratio === null
                  ? '길이를 알 수 없어 진행률을 표시할 수 없습니다'
                  : undefined
              }
            >
              {job.progress.ratio === null
                ? '진행률 미확인'
                : `${formatPercent(job.progress.ratio)} · ${formatEta(job.progress.etaSec)}`}
            </div>
          </div>
        )}
        {job.statusMessage && (
          <div className="mt-1 max-w-[220px] text-xs text-[var(--c-muted)]">
            {job.statusMessage}
          </div>
        )}
      </td>
      <td className="px-3 py-3 tabular-nums">
        {job.outputSizeBytes !== null ? formatBytes(job.outputSizeBytes) : '-'}
        <div className="mt-1 text-xs text-[var(--c-muted)]">
          절감 {formatSavings(job.savingsRatio)}
        </div>
      </td>
      <td className="w-36 px-3 py-3">
        <RowActions job={job} />
      </td>
    </tr>
  );
}

function RowActions({ job }: { job: JobView }): ReactNode {
  const s = job.status;
  const canReorder = s === 'ready' || s === 'queued';
  const canRemove = [
    'ready',
    'queued',
    'completed',
    'no_savings',
    'failed',
    'cancelled',
    'interrupted',
  ].includes(s);
  return (
    <div className="flex flex-wrap items-start gap-1">
      {s === 'ready' && (
        <Button
          variant="secondary"
          onClick={() => void startQueue([job.id])}
          disabled={job.analysis?.support === 'blocked'}
          aria-label={`${job.fileName} 시작`}
        >
          <Icon name="arrow" size={14} /> 시작
        </Button>
      )}
      {s === 'encoding' || s === 'validating' ? (
        <Button
          variant="danger"
          onClick={() => void cancelJob(job.id)}
          aria-label={`${job.fileName} 취소`}
        >
          <Icon name="close" size={14} /> 취소
        </Button>
      ) : null}
      {['failed', 'cancelled', 'interrupted', 'completed', 'no_savings'].includes(s) && (
        <Button onClick={() => void retryJob(job.id)} aria-label={`${job.fileName} 다시 처리`}>
          <Icon name="history" size={14} /> 다시 처리
        </Button>
      )}
      {(canReorder || canRemove) && (
        <details>
          <summary
            aria-label={`${job.fileName} 더보기`}
            className="cursor-pointer rounded px-2 py-2 text-xs text-[var(--c-muted)] hover:bg-[var(--c-surface-2)] hover:text-[var(--c-text)]"
          >
            더보기
          </summary>
          <div className="flex flex-col items-start gap-1 py-1">
            {s === 'queued' && (
              <Button
                onClick={() => void unqueueJob(job.id)}
                aria-label={`${job.fileName} 대기열에서 빼기`}
              >
                대기 해제
              </Button>
            )}
            {canReorder && (
              <>
                <Button
                  onClick={() => void moveJob(job.id, 'up')}
                  aria-label={`${job.fileName} 위로`}
                >
                  <Icon name="arrow" size={14} className="-rotate-90" /> 위로 이동
                </Button>
                <Button
                  onClick={() => void moveJob(job.id, 'down')}
                  aria-label={`${job.fileName} 아래로`}
                >
                  <Icon name="arrow" size={14} className="rotate-90" /> 아래로 이동
                </Button>
              </>
            )}
            {canRemove && (
              <Button
                onClick={() => void removeJob(job.id)}
                aria-label={`${job.fileName} 목록에서 제거`}
              >
                목록에서 제거
              </Button>
            )}
          </div>
        </details>
      )}
    </div>
  );
}
