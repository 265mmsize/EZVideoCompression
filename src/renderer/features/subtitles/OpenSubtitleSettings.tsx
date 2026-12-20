import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { OnlineSubtitleSettings } from '../../../shared/onlineSubtitles';
import { call } from '../../api';
import { Button } from '../../components/ui';
import { nasErrorText } from '../nas/explorerModel';
import './onlineSubtitles.css';

export function OpenSubtitleSettings(): ReactNode {
  const [settings, setSettings] = useState<OnlineSubtitleSettings | null>(null);
  const [enabled, setEnabled] = useState(false),
    [apiKey, setApiKey] = useState(''),
    [username, setUsername] = useState(''),
    [password, setPassword] = useState('');
  const [saveBesideVideo, setSaveBesideVideo] = useState(true);
  const [useAccount, setUseAccount] = useState(true);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const alive = useRef(false),
    request = useRef(0);
  useEffect(() => {
    alive.current = true;
    const generation = ++request.current;
    void call('subtitles:online.status')
      .then((value) => {
        if (!alive.current || generation !== request.current) return;
        setSettings(value);
        setEnabled(value.enabled);
        setUsername(value.username);
        setSaveBesideVideo(value.saveBesideVideo);
        setUseAccount(value.useAccount);
      })
      .catch((reason: unknown) => {
        if (alive.current && generation === request.current) setError(nasErrorText(reason));
      });
    return () => {
      alive.current = false;
    };
  }, []);
  const saveSettings = async (): Promise<void> => {
    if (!settings || busy) return;
    if (enabled && password && !username.trim()) {
      setError('계정을 연결하려면 사용자 이름과 비밀번호를 함께 입력하세요.');
      return;
    }
    if (enabled && username !== settings.username && !password) {
      setError(
        '계정을 변경하려면 비밀번호도 입력하세요. 계정을 지우려면 조회 허용을 끄고 저장한 뒤 다시 설정하세요.',
      );
      return;
    }
    const generation = ++request.current;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const value = await call('subtitles:online.configure', {
        enabled,
        saveBesideVideo,
        useAccount,
        ...(enabled && apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        ...(enabled && password ? { username: username.trim(), password } : {}),
      });
      if (!alive.current || generation !== request.current) return;
      setSettings(value);
      setUsername(value.username);
      setApiKey('');
      setPassword('');
      setNotice(
        value.enabled
          ? '검색 설정을 저장했습니다. 제목과 언어를 확인한 뒤 검색하세요.'
          : '외부 검색을 껐습니다. 보관 중인 로그인 정보도 삭제했습니다.',
      );
    } catch (reason) {
      if (alive.current && generation === request.current) setError(nasErrorText(reason));
    } finally {
      if (alive.current && generation === request.current) setBusy(false);
    }
  };
  return (
    <section
      aria-label="OpenSubtitles 자막 다운로드 설정"
      className="online-subtitles rounded-lg border border-[var(--c-border)] bg-[var(--c-surface)] p-4"
    >
      <h2 className="text-sm font-semibold">OpenSubtitles 자막 다운로드</h2>
      <form
        className="online-subtitles-settings"
        onSubmit={(event) => {
          event.preventDefault();
          void saveSettings();
        }}
      >
        <label className="online-subtitles-check">
          <input
            type="checkbox"
            checked={enabled}
            disabled={!settings || busy}
            onChange={(event) => setEnabled(event.target.checked)}
          />
          OpenSubtitles 검색·다운로드 허용
        </label>
        <p>
          검색할 때 제목·언어를 제공 사이트로 전송합니다. 영상 파일과 NAS 비밀번호는 전송하지
          않습니다.
        </p>
        <label>
          OpenSubtitles API 키
          <input
            type="password"
            autoComplete="off"
            value={apiKey}
            maxLength={512}
            disabled={!settings || busy}
            placeholder={
              settings?.configured
                ? '암호화 보관 중 · 변경할 때만 입력'
                : 'OpenSubtitles API 설정에서 발급'
            }
            onChange={(event) => setApiKey(event.target.value)}
          />
        </label>
        <div className="online-subtitles-account">
          <label>
            OpenSubtitles 사용자 이름 (선택)
            <input
              autoComplete="off"
              value={username}
              maxLength={200}
              disabled={!settings || busy}
              onChange={(event) => setUsername(event.target.value)}
            />
          </label>
          <label>
            OpenSubtitles 비밀번호 (선택)
            <input
              type="password"
              autoComplete="new-password"
              value={password}
              maxLength={1024}
              disabled={!settings || busy}
              placeholder="계정을 연결·변경할 때 입력"
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
        </div>
        <label className="online-subtitles-check">
          <input
            type="checkbox"
            checked={useAccount}
            disabled={!settings || busy}
            onChange={(event) => setUseAccount(event.target.checked)}
          />
          다운로드 시 계정 로그인 사용
        </label>
        <p>
          검색은 API 키만 사용합니다. 계정 로그인을 꺼도 저장된 아이디·비밀번호는 유지합니다. 로그인
          없는 다운로드 한도는 제공 사이트 정책에 따릅니다.
        </p>
        <p>
          API 키는 필수이고 계정은 선택입니다. 계정별 다운로드 허용량은 제공 사이트 정책을 따릅니다.
          키와 비밀번호는 암호화 보관하며 다시 표시하지 않습니다. 허용을 끄고 저장하면 보관 정보를
          삭제합니다.
        </p>
        <label className="online-subtitles-check">
          <input
            type="checkbox"
            checked={saveBesideVideo}
            disabled={!settings || busy}
            onChange={(event) => setSaveBesideVideo(event.target.checked)}
          />
          내려받은 자막을 원본 영상 폴더에도 저장
        </label>
        <p>
          로컬·NAS 영상 옆에 영상명.언어.srt로 저장합니다. 동명 자막은 덮어쓰지 않고 번호를
          붙입니다.
        </p>
        <Button type="submit" variant="primary" disabled={!settings || busy}>
          자막 사이트 설정 저장
        </Button>
      </form>
      {!settings && !error && <p role="status">자막 다운로드 설정을 불러오는 중입니다…</p>}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
