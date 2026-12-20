# VideoSlim Desktop 1.22.0 — 고급 재생 통합

NextPlayer는 VideoSlim이 소유·제어하는 재생 모듈로 포함한다. 영상 출력은 WPF VideoView의 별도 창이며 Electron DOM 안에 영상을 임베드한 구현은 아니다. 앱 라이브러리 선택·제어·상태·데이터·배포·종료 수명 주기를 연결했다.

## 사용

1. 라이브러리에서 영상을 선택해 **고급 플레이어로 재생**을 누른다. 브라우저 영상은 일시정지해 중복 소리를 피한다.
2. 같은 버튼으로 다른 항목을 선택하면 실행 중인 창에서 전환한다. 플레이어 탭에서도 현재 파일·시간·재생 상태와 배속·음량·음소거를 제어할 수 있다.
3. **F5 / 재생 환경설정**은 파일을 열지 않아도 사용할 수 있다. 재생 창의 **고급 제어**에서 자막·A-B·북마크·정밀 프레임 분석을 사용한다.
4. 창 닫기 또는 VideoSlim 종료 시 해당 인스턴스만 정리한다. 별도로 실행한 NextPlayer/Pot-X 프로세스를 이름으로 찾아 종료하지 않는다.

VideoSlim 자체 설정과 재생 환경설정은 구분한다. 재생 JSON/SQLite/로그/임시 분석은 `VideoSlim userData/player` 아래에 저장한다. 독립 NextPlayer의 LocalAppData 데이터와 공유하지 않는다. 기존 브라우저 미리보기의 WebAudio EQ·CSS 영상 효과는 다른 엔진으로 자동 전달되지 않는다. madVR/LAV·ASIO·Whisper·번역은 이번 통합으로 구현되었다고 표시하지 않는다.

## 구현

- `NextPlayerService`: 고정된 동봉 EXE를 셸 없이 실행하고 JSON 요청/상태를 관리한다. UUID pipe 이름을 전달하며 서버는 CurrentUserOnly + Asynchronous named pipe다. 네트워크 포트는 열지 않는다.
- `VideoSlimBridge`: WPF Dispatcher로 실제 ViewModel/재생 엔진에 명령을 전달한다. 응답 ID·프로토콜 버전·준비 메시지·250ms 상태 게시가 있다. 종료·연결 해제·시작 시간 제한으로 소유한 재생 창을 닫는다.
- Renderer→Main: `player:status/open/command/close`, `player:changed`. open은 라이브러리 ID만 받으며 Main에서 파일·유형을 확인한다. seek/rate/volume/mute는 zod 범위 검증, 사용자 임의 경로/EXE/인자는 거부한다. 활성 요청은 최대 64개, 응답 시간 제한과 메시지 크기 제한이 있다.
- .NET↔Node 경계의 경로는 realpath로 정규화한다. Windows TEMP의 8.3 이름(JAMESH~1)을 .NET이 긴 이름으로 바꾸면서 itemId가 null이 되는 사례를 실제 WPF 재생으로 재현했다. 테스트는 짧은 TEMP 경로와 한글·공백·달러 문자를 포함한다.
- 이미 재생목록에 있는 파일을 다시 열 때 요청한 항목을 명시적으로 선택한다. 단순 append/import 후 마지막 항목을 선택하는 동작을 재사용하지 않는다.
- 정상 종료는 파이프 EOF를 사용하고 소유한 child의 close를 기다린다. 12초가 지나도 종료하지 못하면 해당 PID 트리만 종료하는 최종 대체 경로가 있다. 정상 종료 테스트는 이 제한 이전 종료를 확인한다.

## 빌드·배포

`npm run build:player`는 NextPlayer 소스를 자체 포함 win-x64로 게시하고 out/nextplayer에 스테이징한다. 개발자에게 .NET 10 SDK가 필요하며 최종 사용자는 별도 .NET/VLC/Python 설치가 필요하지 않다. 로컬 SDK는 NextPlayer/scripts/bootstrap-sdk.ps1로 준비할 수 있다.

`npm run pack:win`은 FFmpeg 준비 → 기존 native 모듈 → NextPlayer → Electron 빌드 → NSIS/portable 순서다. NextPlayer는 app.asar 밖 `resources/nextplayer`에 두고 DLL·플러그인·FFmpeg·고지를 모두 복사한다. 기본 Chromium 미리보기·라이브러리·압축·편집 경로는 유지한다. 기존 Pot-X 실험 모듈의 소스·서비스·테스트도 유지하며 주 재생 버튼은 NextPlayer로 연결한다.

`verify:win`은 현재 버전의 설치·포터블 페이로드를 추출하여 현재 빌드와 전체 재생 모듈 파일의 해시를 비교한다. 설치 파일 생성·추출 검사와 실제 OS 설치는 다른 검증이다. 패키지는 서명되지 않는다.

## 검증 결과

검증 환경: Windows 10.0.19045 x64, Node 22.23.5, .NET SDK 10.0.404/runtime 10.0.15. 과거 0.2.1의 51개 결과를 이번 실행 개수에 재사용하지 않는다.

- TypeScript node/web 검사와 변경 파일 ESLint 수행.
- .NET 단위 34개 통과: 제어 경로에서 기존 파일을 반복 선택할 때 순번·중복이 잘못되지 않는 회귀 포함. TRX: NextPlayer/TestResults/VideoSlimUnit.
- 실제 NextPlayer 프로세스 테스트: WPF 출력 프레임과 기본 장치 PlayedAudioBuffers 증가, Pause/Seek/rate/volume/mute, 같은 창 파일 전환·기존 항목 재선택, 손상 미디어 오류·회복, F5 모달을 연 상태의 종료·재실행·앱 종료, 원본 SHA-256 보존.
- 개발 Electron E2E 통과: 라이브러리에서 열기·현재 상태·일시정지·배속·한 PID에서 파일 전환, 플레이어 탭, F5, 창 닫기/재열기, Electron 종료 후 자식 PID 종료. 브라우저 미리보기 유지도 확인.

전체 회귀·설치 페이로드·게시 앱 실행 결과는 완료 후 아래에 기록한다. 장치별 GPU/HDR·멀티채널/배타적 출력·물리 스피커 음질·모든 키보드 레이아웃은 검증 완료로 주장하지 않는다.

전체 회귀의 최초 실행은 407개 중 406개 통과, 기존 영상 편집 내보내기 1개 실패였다. Windows `vidstabdetect` 출력 경로의 드라이브 콜론을 필터 옵션/필터 그래프 두 단계로 이스케이프하지 않아 발생했다. 새 실제 FFmpeg drawtext 회귀 테스트도 수정 전 같은 경로 파싱 실패를 보였다. `escapeFilterArg`에 두 단계를 적용하고 콜론·따옴표·쉼표·세미콜론·대괄호·공백·한글이 포함된 파일을 실제로 읽어 출력 MD5가 달라지는지 검사했다. [FFmpeg 공식 이스케이프 규칙](https://ffmpeg.org/ffmpeg-filters.html#Notes-on-filtergraph-escaping)을 참고했으며 실행에는 셸을 사용하지 않는다. 수정 후 관련 15개 테스트가 통과했다. 이는 재생기 프로토콜 오류와 구분되는 기존 Windows 경로 결함이다.

최종 전체 단위/통합 회귀는 **408개 통과, 실패·건너뜀 0**이다. `scratchpad/videoslim-nextplayer-tests-final.json`에 실제 실행 결과를 남겼다. C# 단위는 별도로 34개 통과했다. 최종 패키지 앱으로 라이브러리·기본 미리보기·평점·HEVC 폴백·압축 대기열·설정 미리보기·기존 EQ/화면 효과 회귀 5개와 NextPlayer 통합 1개, 총 **화면 시나리오 6개**가 통과했다. F5 추가 확인에서는 실제 자식 PID의 WPF PreferencesWindow를 Windows UI Automation으로 찾아 검증했다. 개발/게시 앱에서 반복 실행한 같은 시나리오는 개수에 중복 합산하지 않는다.

NSIS/portable 1.22.0 파일을 생성했고, `release/win-unpacked/VideoSlim Desktop.exe`로 실행 검증했다. 실제 설치 마법사를 실행해 OS에 설치·제거하는 검증은 수행하지 않았다. 페이로드 검증 결과는 아래에 기록한다.

최종 `scripts/verify-win-package.mjs`가 **Setup / Portable 두 파일 모두 통과**했다. 추출한 app-64.7z 페이로드는 각각 341,840,165 bytes이며, 루트 FFmpeg 고정 해시·Pot-X 네이티브 파일·NextPlayer 전체 런타임/플러그인/도구/고지를 현재 스테이징 파일 해시와 대조했다. 배포 파일별 SHA-256을 같은 이름의 `.sha256` 파일에 기록한다. 주어진 환경에 PATH의 7z가 없을 때 프로젝트에 설치된 electron-winstaller의 7z를 사용하도록 검증 도구도 보완했다.
