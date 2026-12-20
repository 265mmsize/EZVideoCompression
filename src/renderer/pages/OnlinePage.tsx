import { useViewingFocus } from '../app/ViewingFocus';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { call } from '../api';
import { Button } from '../components/ui';
import { PageHeader } from '../design-system/PageHeader';
import { errorText } from '../stores/appStore';
import { useBrowserAddress } from '../features/browser/useBrowserLocation';
import {
  EMPTY_ONLINE_BROWSER,
  ONLINE_SERVICES,
  onlineUrl,
  type OnlineBrowserCommand,
} from '../../shared/onlineBrowser';

export function OnlinePage({
  title = '온라인 OTT',
  services = ONLINE_SERVICES,
  description = '공식 사이트를 앱 안에서 탐색하고 감상하세요.',
  notice = '로그인은 이번 앱 실행 동안 유지되며 잠금·종료 시 지워집니다. Netflix 등 유료 OTT의 보호 영상은 현재 내장 브라우저에서 재생을 보장하지 않습니다. 재생이 제한되면 기본 브라우저에서 여세요.',
}: {
  title?: string;
  services?: readonly { name: string; url: string }[];
  description?: string;
  notice?: string;
}): ReactNode {
  const { focused, setFocused } = useViewingFocus();
  const [compact, setCompact] = useState(false);
  const [lease] = useState(() => crypto.randomUUID());
  const [status, setStatus] = useState(EMPTY_ONLINE_BROWSER);
  const [url, setUrl] = useBrowserAddress(
    status.url || services[0]?.url || 'https://www.youtube.com/',
  );
  const [error, setError] = useState('');
  const host = useRef<HTMLDivElement>(null);
  const alive = useRef(false);
  const rect = useCallback(() => {
    const box = host.current?.getBoundingClientRect();
    return {
      x: Math.max(0, box?.x ?? 0),
      y: Math.max(0, box?.y ?? 0),
      width: Math.max(0, box?.width ?? 0),
      height: Math.max(0, box?.height ?? 0),
    };
  }, []);
  const run = async (command: OnlineBrowserCommand): Promise<void> => {
    setError('');
    try {
      const result = await call('online:browser', command);
      if (alive.current) {
        setStatus(result);
        if (command.action === 'open') setCompact(true);
      }
    } catch (reason) {
      if (alive.current) setError(errorText(reason));
    }
  };
  const open = (address: string): void => {
    const target = onlineUrl(address.includes('://') ? address : `https://${address}`);
    if (!target) {
      setError('공개 HTTPS 사이트 주소를 입력하세요.');
      return;
    }
    setUrl(target);
    void run({ action: 'open', lease, url: target, bounds: rect() });
  };
  useEffect(() => {
    alive.current = true;
    let pending = false;
    const poll = setInterval(() => {
      if (pending) return;
      pending = true;
      void call('online:browser', { action: 'status', lease })
        .then((value) => {
          if (alive.current) setStatus(value);
        })
        .catch(() => {})
        .finally(() => {
          pending = false;
        });
    }, 700);
    const measure = (): void => {
      void call('online:browser', { action: 'bounds', lease, bounds: rect() }).catch(() => {});
    };
    const observer = new ResizeObserver(measure);
    if (host.current) observer.observe(host.current);
    window.addEventListener('scroll', measure, true);
    window.addEventListener('resize', measure);
    return () => {
      alive.current = false;
      clearInterval(poll);
      observer.disconnect();
      window.removeEventListener('scroll', measure, true);
      window.removeEventListener('resize', measure);
      void call('online:browser', { action: 'close', lease }).catch(() => {});
    };
  }, [lease, rect]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-1 p-1" aria-label={`${title} 브라우저`}>
      <div className="flex min-h-9 shrink-0 items-center gap-2 px-1 text-xs">
        <strong className="shrink-0">{title}</strong>
        <span
          className="min-w-0 flex-1 truncate text-[var(--c-muted)]"
          aria-label={status.url ? '현재 웹 주소' : undefined}
          title={status.url}
        >
          {status.title ? status.title + ' · ' : ''}
          {status.url}
        </span>
        <Button aria-expanded={!compact} onClick={() => setCompact(!compact)}>
          {compact ? '메뉴 펼치기' : '메뉴 접기'}
        </Button>
        <Button
          onClick={() => {
            setFocused(!focused);
            setCompact(true);
          }}
        >
          {focused ? '집중 보기 해제' : '집중 보기'}
        </Button>
      </div>
      <div hidden={compact} className="shrink-0 space-y-2 px-3 py-2">
        <PageHeader title={title} description={description} />
        <div className="flex flex-wrap gap-2" aria-label="OTT 바로가기">
          {services.map((service) => (
            <Button key={service.name} onClick={() => open(service.url)}>
              {service.name}
            </Button>
          ))}
        </div>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            open(url);
          }}
        >
          <Button
            aria-label="브라우저 뒤로"
            disabled={!status.canBack}
            onClick={() => void run({ action: 'back', lease })}
          >
            ←
          </Button>
          <Button
            aria-label="브라우저 앞으로"
            disabled={!status.canForward}
            onClick={() => void run({ action: 'forward', lease })}
          >
            →
          </Button>
          <Button
            disabled={!status.open}
            onClick={() => void run({ action: status.loading ? 'stop' : 'reload', lease })}
          >
            {status.loading ? '로딩 중지' : '새로고침'}
          </Button>
          <input
            className="min-w-48 flex-1 rounded border border-[var(--c-border)] bg-[var(--c-surface)] px-3 py-2 text-sm"
            aria-label="사이트 주소"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
          <Button type="submit" variant="primary">
            이동
          </Button>
          <Button disabled={!status.open} onClick={() => void run({ action: 'fullscreen', lease })}>
            전체 화면
          </Button>
          <Button disabled={!status.open} onClick={() => void run({ action: 'external', lease })}>
            기본 브라우저에서 열기
          </Button>
          <Button disabled={!status.open} onClick={() => void run({ action: 'clear', lease })}>
            로그아웃 · 세션 지우기
          </Button>
        </form>
        <p className="text-xs text-[var(--c-muted)]">{notice}</p>
      </div>
      {(error || status.error) && (
        <p role="alert" className="text-sm text-[var(--c-danger)]">
          {error || status.error}
        </p>
      )}
      <div
        ref={host}
        className="min-h-0 flex-1 overflow-hidden border border-[var(--c-border)] bg-[var(--c-surface)]"
        aria-label="내장 브라우저 표시 영역"
      >
        {!status.open && (
          <div className="flex h-full min-h-64 flex-col items-center justify-center gap-3 text-sm text-[var(--c-muted)]">
            <p>위 서비스를 선택하면 해당 사이트에 접속합니다.</p>
            <Button
              variant="primary"
              onClick={() => open(services[0]?.url ?? 'https://www.youtube.com/')}
            >
              {services[0]?.name ?? '서비스'} 시작
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
