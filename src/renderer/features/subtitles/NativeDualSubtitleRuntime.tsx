import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { PlayerStatus } from '../../../shared/types/domain';
import { call, subscribe } from '../../api';
import { nasErrorText } from '../nas/explorerModel';
import { cueAt, parseSubtitles } from '../../library/subtitleParse';
import { useDualSubtitles } from './useDualSubtitles';
import {
  bindNativeSubtitleRuntime,
  publishNativeSubtitleView,
  type NativeTextTrack,
} from './nativeDualSubtitleStore';
interface CaptionFrame {
  itemId: string;
  mediaSession: string;
  primary: string;
  secondary: string;
  primaryX: number;
  primaryY: number;
  secondaryX: number;
  secondaryY: number;
  fontSize: number;
  enabled: boolean;
}
/** Mounted once by the private App, outside workspace routes and their controls. */
export function NativeDualSubtitleRuntime(): ReactNode {
  const [status, setStatus] = useState<PlayerStatus | null>(null);
  useEffect(() => {
    let alive = true;
    let changed = false;
    const off = subscribe('player:changed', (value) => {
      changed = true;
      if (alive) setStatus(value);
    });
    void call('player:status')
      .then((value) => {
        if (alive && !changed) setStatus(value);
      })
      .catch(() => {});
    return () => {
      alive = false;
      off();
    };
  }, []);
  return status?.running &&
    status.itemId &&
    !status.itemId.startsWith('music:') &&
    status.mediaSession ? (
    <NativeDualSubtitleSession key={`${status.itemId}:${status.mediaSession}`} status={status} />
  ) : null;
}
function NativeDualSubtitleSession({ status }: { status: PlayerStatus }): ReactNode {
  const itemId = status.itemId ?? '';
  const mediaSession = status.mediaSession ?? '';
  const [owner] = useState(() => Symbol('native-subtitle-session'));
  const [revision, setRevision] = useState(0);
  const [preferredId, setPreferredId] = useState<string>();
  const [tracks, setTracks] = useState<NativeTextTrack[]>([]),
    [selected, setSelected] = useState(''),
    [issue, setIssue] = useState('');
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    let alive = true;
    const local = /^[a-f0-9-]{36}$/i.test(itemId)
      ? call('library:subtitles', { id: itemId }).catch(() => [])
      : Promise.resolve([]);
    void Promise.all([local, call('subtitles:online.saved', { itemId }).catch(() => [])]).then(
      ([sidecars, saved]) => {
        if (!alive) return;
        const list: NativeTextTrack[] = [
          ...sidecars.map((track, index) => ({
            ...track,
            id: `local:${index}:${track.fileName}`,
            format:
              track.format === 'ssa'
                ? ('ssa' as const)
                : track.format === 'ass'
                  ? ('ass' as const)
                  : track.format === 'webvtt'
                    ? ('webvtt' as const)
                    : ('srt' as const),
          })),
          ...saved.map((track) => ({ ...track, id: `online:${track.id}` })),
        ];
        setTracks(list);
        setSelected((old) =>
          preferredId && list.some((track) => track.id === `online:${preferredId}`)
            ? `online:${preferredId}`
            : list.some((track) => track.id === old)
              ? old
              : (list[0]?.id ?? ''),
        );
      },
    );
    return () => {
      alive = false;
    };
  }, [itemId, revision, preferredId]);
  const track = tracks.find((value) => value.id === selected);
  const cues = useMemo(() => (track ? parseSubtitles(track.text, track.format) : []), [track]);
  const cue = cueAt(cues, status.timeMs / 1000 - offset);
  const nextCues = useMemo(() => {
    const index = cue ? cues.indexOf(cue) : -1;
    return index < 0 ? [] : cues.slice(index + 1, index + 4).map((value) => value.text);
  }, [cue, cues]);
  const active = status.ready && ['Playing', 'Paused'].includes(status.state);
  const dual = useDualSubtitles({
    itemId,
    currentCue: cue?.text ?? '',
    nextCues,
    originalLanguage: track?.language ?? undefined,
    active,
  });
  const layout = dual.layout;
  const selectTrack = useCallback((id: string): void => {
    setSelected(id);
    setOffset(0);
  }, []);
  const changeOffset = useCallback((value: number): void => {
    setOffset(Number.isFinite(value) ? Math.max(-600, Math.min(600, value)) : 0);
  }, []);
  const onlineApplied = useCallback((id: string): void => {
    setPreferredId(id);
    setRevision((old) => old + 1);
    setOffset(0);
  }, []);
  const settingsChanged = dual.settingsChanged;
  useEffect(
    () =>
      bindNativeSubtitleRuntime({ itemId, mediaSession }, owner, {
        selectTrack,
        setOffset: changeOffset,
        onlineApplied,
        settingsChanged,
      }),
    [itemId, mediaSession, owner, selectTrack, changeOffset, onlineApplied, settingsChanged],
  );
  const error = dual.error || dual.serviceError || issue;
  useEffect(() => {
    publishNativeSubtitleView(owner, {
      itemId,
      mediaSession,
      tracks,
      selected,
      offset,
      status: dual.status,
      pending: dual.pending,
      error,
      hasTrack: !!track,
    });
  }, [
    owner,
    itemId,
    mediaSession,
    tracks,
    selected,
    offset,
    dual.status,
    dual.pending,
    error,
    track,
  ]);
  const overlayEnabled = layout.enabled && active && !!track;
  const frame: CaptionFrame = {
    itemId,
    mediaSession,
    primary: (overlayEnabled && dual.showOriginal ? (cue?.text ?? '') : '').slice(0, 4000),
    secondary: overlayEnabled ? dual.translated.slice(0, 4000) : '',
    primaryX: overlayEnabled ? layout.primaryX : 50,
    primaryY: overlayEnabled ? layout.primaryY : 90,
    secondaryX: overlayEnabled ? layout.secondaryX : 50,
    secondaryY: overlayEnabled ? layout.secondaryY : 10,
    fontSize: overlayEnabled ? layout.fontSize : 24,
    enabled: overlayEnabled,
  };
  const frameKey = JSON.stringify(frame);
  const pending = useRef<CaptionFrame | null>(null),
    inFlight = useRef(false),
    live = useRef(false);
  const isLive = (): boolean => live.current;
  const flush = useEffectEvent(async () => {
    if (!isLive() || inFlight.current) return;
    const value = pending.current;
    if (!value) return;
    pending.current = null;
    inFlight.current = true;
    try {
      await call('player:dualCaption', value);
      if (isLive()) setIssue('');
    } catch (reason) {
      if (isLive() && value.enabled) setIssue(nasErrorText(reason));
    } finally {
      inFlight.current = false;
    }
  });
  useEffect(() => {
    if (!mediaSession) return;
    live.current = true;
    const timer = setInterval(() => void flush(), 100);
    return () => {
      live.current = false;
      clearInterval(timer);
      pending.current = null;
      void call('player:dualCaption', {
        itemId,
        mediaSession,
        primary: '',
        secondary: '',
        primaryX: 50,
        primaryY: 90,
        secondaryX: 50,
        secondaryY: 10,
        fontSize: 24,
        enabled: false,
      }).catch(() => {});
    };
  }, [itemId, mediaSession]);
  useEffect(() => {
    if (mediaSession) pending.current = JSON.parse(frameKey) as CaptionFrame;
  }, [frameKey, mediaSession]);
  return null;
}
