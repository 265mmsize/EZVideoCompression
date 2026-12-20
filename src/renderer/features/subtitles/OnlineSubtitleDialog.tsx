import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type {
  OnlineSubtitleCandidate,
  OnlineSubtitleDocument,
  OnlineSubtitleSettings,
  SubtitleLanguage,
} from '../../../shared/onlineSubtitles';
import { call } from '../../api';
import { Button } from '../../components/ui';
import { NasDialog } from '../nas/NasDialog';
import { nasErrorText } from '../nas/explorerModel';
import '../nas/nasExplorer.css';
import './onlineSubtitles.css';
import { SettingsNavigationContext } from '../../app/SettingsNavigation';

const languages: readonly [SubtitleLanguage, string][] = [
  ['ko', '한국어'],
  ['en', '영어'],
  ['ja', '일본어'],
  ['zh-CN', '중국어 간체'],
  ['zh-TW', '중국어 번체'],
  ['fr', '프랑스어'],
  ['de', '독일어'],
  ['es', '스페인어'],
  ['th', '태국어'],
  ['vi', '베트남어'],
];
function searchTitle(fileName: string): string {
  const plain = fileName
    .replace(/\.(?:mkv|mp4|avi|mov|wmv|webm|m4v|ts|m2ts|mpg|mpeg|flv)$/i, '')
    .replace(/[._]/g, ' ');
  const release =
    /\b(?:2160p|1080p|1080i|720p|480p|4k|uhd|blu[- ]?ray|brrip|bdrip|web[- ]?dl|webrip|hdrip|hdtv|hevc|h[ .]?26[45]|x26[45]|av1|10bit|aac|dts|ddp)\b/i.exec(
      plain,
    );
  return (release ? plain.slice(0, release.index) : plain)
    .replace(/[([{ -]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function OnlineSubtitleDialog({
  itemId,
  initialQuery = '',
  target,
  onApplied,
  onClose,
}: {
  itemId: string;
  initialQuery?: string;
  target: 'browser' | 'native';
  onApplied?: (subtitle: OnlineSubtitleDocument) => void;
  onClose: () => void;
}): ReactNode {
  const [settings, setSettings] = useState<OnlineSubtitleSettings | null>(null);
  const openSettings = useContext(SettingsNavigationContext);
  const [saveBesideVideo, setSaveBesideVideo] = useState(true);
  const [query, setQuery] = useState(() => searchTitle(initialQuery));
  const [language, setLanguage] = useState<SubtitleLanguage>('ko');
  const [results, setResults] = useState<OnlineSubtitleCandidate[]>([]);
  const [saved, setSaved] = useState<OnlineSubtitleDocument[]>([]);
  const [searched, setSearched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const alive = useRef(false);
  const request = useRef(0);
  const queryEdited = useRef(false);

  useEffect(() => {
    alive.current = true;
    const generation = ++request.current;
    void call('subtitles:online.status')
      .then((value) => {
        if (!alive.current || generation !== request.current) return;
        setSettings(value);
        setSaveBesideVideo(value.saveBesideVideo);
      })
      .catch((reason: unknown) => {
        if (alive.current && generation === request.current) setError(nasErrorText(reason));
      });
    void call('subtitles:online.saved', { itemId })
      .then((value) => {
        if (alive.current)
          setSaved((old) => {
            const known = new Set(old.map((document) => document.id));
            return [...old, ...value.filter((document) => !known.has(document.id))];
          });
      })
      .catch(() => {});
    if (/^[0-9a-f-]{36}$/i.test(itemId)) {
      void call('cinema:get', { id: itemId })
        .then((movie) => {
          if (alive.current && !queryEdited.current)
            setQuery(
              movie.info.source === 'filename'
                ? searchTitle(movie.item.fileName)
                : movie.info.title,
            );
        })
        .catch(() => {
          if (!initialQuery)
            void call('library:item.get', { id: itemId })
              .then((item) => {
                if (alive.current && !queryEdited.current) setQuery(searchTitle(item.fileName));
              })
              .catch(() => {});
        });
    }
    return () => {
      alive.current = false;
    };
  }, [itemId, initialQuery]);

  const search = async (): Promise<void> => {
    if (!settings?.enabled || !query.trim() || busy) return;
    const generation = ++request.current;
    setBusy(true);
    setError('');
    setNotice('');
    setResults([]);
    setSearched(false);
    try {
      const value = await call('subtitles:online.search', {
        itemId,
        query: query.trim(),
        language,
      });
      if (alive.current && generation === request.current) {
        setResults(value);
        setSearched(true);
      }
    } catch (reason) {
      if (alive.current && generation === request.current) setError(nasErrorText(reason));
    } finally {
      if (alive.current && generation === request.current) setBusy(false);
    }
  };
  const download = async (candidate: OnlineSubtitleCandidate): Promise<void> => {
    if (busy) return;
    const generation = ++request.current;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await call('subtitles:online.download', {
        itemId,
        candidateId: candidate.id,
        target,
        saveBesideVideo,
      });
      if (!alive.current || generation !== request.current) return;
      if (target === 'browser' || result.nativeApplied) onApplied?.(result.subtitle);
      setSaved((old) => [
        result.subtitle,
        ...old.filter((value) => value.id !== result.subtitle.id),
      ]);
      setNotice(
        target === 'browser' || result.nativeApplied
          ? `${result.subtitle.fileName} 자막을 적용했습니다.`
          : `${result.subtitle.fileName} 자막을 보관했습니다. 재생 중인 영상과 적용 상태를 확인하세요.`,
      );
      if (result.savedFileName) {
        const fileName = result.savedFileName;
        setNotice((old) => old + ' 영상 폴더에 ' + fileName + ' 저장 완료.');
      }
      if (result.applyError || result.saveError)
        setError([result.applyError, result.saveError].filter(Boolean).join(' '));
      if (result.quota?.remaining !== null && result.quota?.remaining !== undefined)
        setNotice(
          (old) =>
            `${old} 남은 다운로드 ${result.quota?.remaining}회${result.quota?.resetAt ? ` · 초기화 ${result.quota.resetAt}` : ''}`,
        );
      setResults((old) => old.filter((value) => value.id !== candidate.id));
    } catch (reason) {
      if (alive.current && generation === request.current) setError(nasErrorText(reason));
    } finally {
      if (alive.current && generation === request.current) setBusy(false);
    }
  };
  const saveSidecar = async (document: OnlineSubtitleDocument): Promise<void> => {
    if (busy) return;
    const generation = ++request.current;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await call('subtitles:online.saveSidecar', {
        itemId,
        subtitleId: document.id,
      });
      if (alive.current && generation === request.current)
        setNotice('영상 폴더에 ' + result.fileName + ' 저장 완료.');
    } catch (reason) {
      if (alive.current && generation === request.current) setError(nasErrorText(reason));
    } finally {
      if (alive.current && generation === request.current) setBusy(false);
    }
  };
  const applySaved = async (document: OnlineSubtitleDocument): Promise<void> => {
    if (busy) return;
    const generation = ++request.current;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await call('subtitles:online.apply', {
        itemId,
        subtitleId: document.id,
        target,
      });
      if (!alive.current || generation !== request.current) return;
      if (target === 'browser' || result.nativeApplied) onApplied?.(result.subtitle);
      setNotice(
        result.nativeApplied || target === 'browser'
          ? `${result.subtitle.fileName} 보관 자막을 적용했습니다.`
          : '보관 자막을 적용하지 못했습니다. 재생 영상을 확인하세요.',
      );
      if (result.applyError) setError(result.applyError);
    } catch (reason) {
      if (alive.current && generation === request.current) setError(nasErrorText(reason));
    } finally {
      if (alive.current && generation === request.current) setBusy(false);
    }
  };

  return (
    <NasDialog title="온라인 자막 검색" onClose={onClose}>
      <div className="online-subtitles">
        <p className="online-subtitles-intro">
          OpenSubtitles에서 제목과 언어로 찾고, 영상 버전이 맞는 자막을 직접 선택합니다.
        </p>
        <div className="online-subtitles-heading">
          <span>
            {settings?.enabled
              ? '외부 자막 검색 허용됨'
              : '설정에서 OpenSubtitles API 키와 검색 허용을 확인하세요.'}
          </span>
          <Button
            disabled={busy}
            onClick={() => {
              onClose();
              openSettings();
            }}
          >
            설정에서 자막 다운로드 관리
          </Button>
        </div>
        <label className="online-subtitles-check">
          <input
            type="checkbox"
            checked={saveBesideVideo}
            disabled={busy || !settings}
            onChange={(event) => setSaveBesideVideo(event.target.checked)}
          />
          원본 영상 폴더에도 자막 저장
        </label>
        <p>체크하면 로컬·NAS 영상 옆에 SRT를 저장합니다. 기존 자막은 덮어쓰지 않습니다.</p>
        <form
          className="online-subtitles-search"
          onSubmit={(event) => {
            event.preventDefault();
            void search();
          }}
        >
          <label>
            자막 검색어
            <input
              required
              maxLength={200}
              value={query}
              disabled={busy}
              onChange={(event) => {
                queryEdited.current = true;
                setQuery(event.target.value);
              }}
              placeholder="영화 제목 또는 릴리스 이름"
            />
          </label>
          <label>
            자막 언어
            <select
              value={language}
              disabled={busy}
              onChange={(event) => setLanguage(event.target.value as SubtitleLanguage)}
            >
              {languages.map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <Button
            type="submit"
            variant="primary"
            disabled={busy || !settings?.enabled || !query.trim()}
          >
            자막 검색
          </Button>
        </form>
        <p className="online-subtitles-note">
          선택한 자막을 내려받을 때 사이트의 다운로드 횟수가 차감될 수 있습니다. 자동
          다운로드·재시도는 하지 않습니다. 원본 영상·옆의 자막 파일을 덮어쓰지 않습니다.
        </p>
        {error && (
          <p className="online-subtitles-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="online-subtitles-notice" role="status">
            {notice}
          </p>
        )}
        {busy && <p role="status">처리 중…</p>}
        {saved.length > 0 && (
          <section className="online-subtitles-saved" aria-label="보관한 온라인 자막">
            <h3>보관한 자막</h3>
            <p>다시 적용할 때 다운로드 횟수를 사용하지 않습니다.</p>
            {saved.map((document) => (
              <article key={document.id}>
                <span>
                  {document.fileName} · {document.language}
                </span>
                <Button disabled={busy} onClick={() => void applySaved(document)}>
                  보관 자막 적용
                </Button>
                <Button disabled={busy} onClick={() => void saveSidecar(document)}>
                  영상 폴더에 저장
                </Button>
              </article>
            ))}
          </section>
        )}
        {searched && !results.length && !notice && (
          <p className="online-subtitles-empty">
            검색 결과가 없습니다. 제목이나 언어를 바꾸어 다시 검색하세요.
          </p>
        )}
        <div className="online-subtitles-results" role="list" aria-label="온라인 자막 검색 결과">
          {results.map((candidate) => (
            <article key={candidate.id} role="listitem">
              <div>
                <strong>{candidate.title}</strong>
                <p className="online-subtitles-release">
                  {candidate.release || candidate.fileName}
                </p>
                <p>
                  {candidate.language} · 다운로드 {candidate.downloads.toLocaleString()}
                  {candidate.fps ? ` · ${candidate.fps} fps` : ''}
                  {candidate.hearingImpaired ? ' · 청각장애인용' : ''}
                </p>
                <small>{candidate.fileName}</small>
              </div>
              <Button disabled={busy} onClick={() => void download(candidate)}>
                내려받아 적용
              </Button>
            </article>
          ))}
        </div>
        <footer>
          자막 제공: OpenSubtitles.com · 검색 결과의 릴리스·프레임률이 영상과 맞는지 확인하세요.
          자막 싱크는 적용 후 조절할 수 있습니다.
        </footer>
      </div>
    </NasDialog>
  );
}
