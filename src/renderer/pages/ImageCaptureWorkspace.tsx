import './ImageCaptureWorkspace.css';
import { useImageDialog } from './useImageDialog';
import { notify } from '../stores/appStore';
import { useState, type ReactNode } from 'react';
import type { CaptureCommand, CaptureSettings, CaptureWorkspace } from '../../shared/capture';
import { Button } from '../components/ui';
import { libraryApi } from '../library/libraryActions';

export function ImageCaptureWorkspace({
  workspace,
  onChange,
  onOpen,
  onClose,
}: {
  workspace: CaptureWorkspace;
  onChange: (w: CaptureWorkspace) => void;
  onOpen: (path: string) => void;
  onClose: () => void;
}): ReactNode {
  const [selected, setSelected] = useState<string[]>([]),
    [settings, setSettings] = useState(false),
    [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState(workspace.settings);
  const patch = (p: Partial<CaptureSettings>) => setDraft((s) => ({ ...s, ...p }));
  const run = async (command: CaptureCommand) => {
    setBusy(true);
    try {
      const result = await libraryApi.captureWorkspace(command);
      if (result) {
        onChange(result);
        if (
          command.action === 'settings' &&
          command.settings.shortcut !== 'off' &&
          result.shortcutActive === false
        )
          notify('error', '캡처 단축키를 등록하지 못했습니다. 다른 단축키를 선택하세요.');
      }
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    if (busy) void libraryApi.captureWorkspace({ action: 'cancel' });
    onClose();
  };
  const dialogRef = useImageDialog(close);
  const rows = workspace.entries,
    ids = selected.filter((id) => rows.some((r) => r.id === id));
  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="최근 캡처와 설정"
      className="absolute inset-0 z-30 flex items-center justify-center bg-black/60 p-5"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !busy) onClose();
      }}
    >
      <div className="flex max-h-full w-[900px] flex-col gap-3 overflow-auto rounded-xl border border-[var(--c-border)] bg-[var(--c-surface)] p-5 text-sm">
        <div className="flex items-center gap-2">
          <h2 className="mr-auto text-lg font-semibold">최근 캡처</h2>
          <Button
            onClick={() => {
              setSettings(!settings);
              setDraft(workspace.settings);
            }}
          >
            캡처 설정
          </Button>
          <Button disabled={busy} onClick={close}>
            닫기
          </Button>
        </div>
        {settings ? (
          <>
            <p className="text-xs text-[var(--c-muted)]">
              캡처 원본과 편집 내용은 앱 전용 폴더에 보관됩니다. 사용자 원본과 내보낸 파일은 자동
              정리하지 않습니다.
            </p>
            <div className="capture-settings-grid grid grid-cols-2 gap-3">
              <label>
                기본 캡처 방식{' '}
                <select
                  aria-label="기본 캡처 방식"
                  value={draft.options.mode}
                  onChange={(e) =>
                    patch({
                      options: {
                        ...draft.options,
                        mode: e.target.value as CaptureSettings['options']['mode'],
                      },
                    })
                  }
                >
                  {[
                    ['source', '화면 / 창 전체'],
                    ['rectangle', '사각 영역'],
                    ['polygon', '다각형 영역'],
                    ['fixed', '고정 크기'],
                    ['unit', '컨트롤 단위'],
                    ['scroll', '자동 스크롤'],
                  ].map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                스크롤 최대 장수{' '}
                <input
                  type="number"
                  min={2}
                  max={30}
                  value={draft.options.scrollFrames}
                  onChange={(e) =>
                    patch({ options: { ...draft.options, scrollFrames: Number(e.target.value) } })
                  }
                />
              </label>
              <label>
                고정 크기 너비{' '}
                <input
                  type="number"
                  min={16}
                  max={16384}
                  value={draft.options.width}
                  onChange={(e) =>
                    patch({ options: { ...draft.options, width: Number(e.target.value) } })
                  }
                />
              </label>
              <label>
                고정 크기 높이{' '}
                <input
                  type="number"
                  min={16}
                  max={16384}
                  value={draft.options.height}
                  onChange={(e) =>
                    patch({ options: { ...draft.options, height: Number(e.target.value) } })
                  }
                />
              </label>
              <label>
                기본 저장 형식{' '}
                <select
                  aria-label="캡처 저장 형식"
                  value={draft.format}
                  onChange={(e) => patch({ format: e.target.value as CaptureSettings['format'] })}
                >
                  {['png', 'jpeg', 'webp', 'bmp', 'gif'].map((v) => (
                    <option key={v} value={v}>
                      {v.toUpperCase()}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                JPEG / WebP 품질{' '}
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={draft.quality}
                  onChange={(e) => patch({ quality: Number(e.target.value) })}
                />
              </label>
              <label>
                최근 목록 개수{' '}
                <input
                  type="number"
                  min={5}
                  max={50}
                  value={draft.limit}
                  onChange={(e) => patch({ limit: Number(e.target.value) })}
                />
              </label>
              <label>
                보관 일수{' '}
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={draft.retentionDays}
                  onChange={(e) => patch({ retentionDays: Number(e.target.value) })}
                />
              </label>
              <label>
                파일명 앞부분{' '}
                <input
                  maxLength={80}
                  value={draft.namePrefix}
                  onChange={(e) => patch({ namePrefix: e.target.value })}
                />
              </label>
              <label>
                지연(초){' '}
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={draft.delaySec}
                  onChange={(e) => patch({ delaySec: Number(e.target.value) })}
                />
              </label>
              <label>
                캡처 단축키{' '}
                <select
                  aria-label="캡처 단축키"
                  value={draft.shortcut}
                  onChange={(e) =>
                    patch({ shortcut: e.target.value as CaptureSettings['shortcut'] })
                  }
                >
                  <option value="off">사용 안 함</option>
                  <option value="CommandOrControl+Shift+1">Ctrl + Shift + 1</option>
                  <option value="PrintScreen">Print Screen</option>
                </select>
              </label>
              <label>
                가이드 색{' '}
                <input
                  type="color"
                  value={draft.options.guideColor}
                  onChange={(e) =>
                    patch({ options: { ...draft.options, guideColor: e.target.value } })
                  }
                />
              </label>
              {(
                ['hideApp', 'autoClipboard', 'autoSave', 'tray', 'closeToTray', 'startup'] as const
              ).map((key, i) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={draft[key]}
                    onChange={(e) => patch({ [key]: e.target.checked })}
                  />{' '}
                  {
                    [
                      '캡처 중 앱 숨기기',
                      '캡처 후 클립보드 복사',
                      '캡처 후 자동 저장',
                      '트레이 아이콘 사용',
                      '닫을 때 트레이로 숨기기 (트레이 사용 시)',
                      'Windows 시작 시 실행 (설치 버전)',
                    ][i]
                  }
                </label>
              ))}
              <label>
                <input
                  type="checkbox"
                  checked={draft.options.includeCursor}
                  onChange={(e) =>
                    patch({ options: { ...draft.options, includeCursor: e.target.checked } })
                  }
                />{' '}
                화면/영역 캡처에 마우스 커서 포함
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={draft.options.border}
                  onChange={(e) =>
                    patch({ options: { ...draft.options, border: e.target.checked } })
                  }
                />{' '}
                영역 캡처에 가이드 색 테두리 포함
              </label>
            </div>
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate">
                저장 폴더: {workspace.settings.outputDir || '저장할 때 선택'}
              </span>
              <Button onClick={() => void run({ action: 'pickFolder' })}>폴더 선택</Button>
            </div>
            <p className="text-xs text-[var(--c-muted)]">
              고정한 캡처는 최대 5개이며 자동 정리에서 제외됩니다. 단축키 충돌 시 다른 앱이나
              Windows 설정을 변경하지 않습니다.
            </p>
            <div className="flex gap-2">
              <Button
                disabled={busy}
                onClick={() => {
                  void run({
                    action: 'settings',
                    settings: { ...draft, outputDir: workspace.settings.outputDir },
                  }).then(() => setSettings(false));
                }}
              >
                설정 적용
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={() => setSelected(ids.length === rows.length ? [] : rows.map((r) => r.id))}
              >
                전체 선택
              </Button>
              <Button
                disabled={!ids.length || busy}
                onClick={() => void run({ action: 'save', ids })}
              >
                선택 저장 ({ids.length})
              </Button>
              <Button
                disabled={!rows.length || busy}
                onClick={() => void run({ action: 'save', ids: rows.map((r) => r.id) })}
              >
                모두 저장
              </Button>
              <Button
                disabled={!ids.length || busy}
                onClick={() => void run({ action: 'print', ids })}
              >
                선택 인쇄
              </Button>
              <Button
                disabled={!ids.length || busy}
                onClick={() => {
                  if (
                    window.confirm(
                      '선택한 캡처 원본과 편집 내용을 앱 보관함에서 삭제할까요? 내보낸 파일은 유지됩니다.',
                    )
                  )
                    void run({ action: 'remove', ids });
                }}
              >
                선택 삭제
              </Button>
              {busy && (
                <Button onClick={() => void libraryApi.captureWorkspace({ action: 'cancel' })}>
                  작업 취소
                </Button>
              )}
            </div>
            {!rows.length ? (
              <p className="py-12 text-center text-[var(--c-muted)]">
                최근 캡처가 없습니다. 화면을 캡처하면 여기에 표시됩니다.
              </p>
            ) : (
              <div className="grid grid-cols-3 gap-3">
                {rows.map((row) => (
                  <div key={row.id} className="rounded-lg border border-[var(--c-border)] p-2">
                    <div className="flex items-center justify-between">
                      <label>
                        <input
                          type="checkbox"
                          aria-label={`캡처 선택 ${row.id}`}
                          checked={ids.includes(row.id)}
                          onChange={(e) =>
                            setSelected((s) =>
                              e.target.checked ? [...s, row.id] : s.filter((id) => id !== row.id),
                            )
                          }
                        />{' '}
                        {row.saved ? '저장됨' : '미저장 / 편집 중'}
                      </label>
                      <Button
                        disabled={busy}
                        onClick={() => void run({ action: 'pin', id: row.id, pinned: !row.pinned })}
                      >
                        {row.pinned ? '고정 해제' : '고정'}
                      </Button>
                    </div>
                    <button
                      type="button"
                      aria-label={`캡처 열기 ${row.createdAt}`}
                      onClick={() => onOpen(row.path)}
                      className="w-full"
                    >
                      <img
                        src={row.thumbnailDataUrl}
                        alt="캡처 미리보기"
                        className="my-2 h-28 w-full object-contain"
                      />
                      <span className="block text-xs text-[var(--c-muted)]">
                        {new Date(row.createdAt).toLocaleString()} · {row.width}×{row.height}
                      </span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
