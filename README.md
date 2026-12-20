# VideoSlim Desktop

**현재 버전: 1.41.0** — 화면 캡처, 도형·텍스트·모자이크 주석, 최근 캡처 관리, Windows 로컬 OCR과 얼굴 모자이크를 이미지 편집기에 통합했습니다. 음악·DSP·NAS·Plex·오디오/영상 편집의 누적 개선도 포함합니다.

[전체 변경 이력과 Windows 패키지 검증](docs/RELEASE_NOTES.md) · [캡처·이미지 편집 사용법과 지원 범위](docs/IMAGE_CAPTURE_EDITOR.md). AI 화질 복원·배경 제거·사물 제거는 아직 미구현입니다. 설치 파일은 Git 소스에 포함하지 않으며 로컬 배포 폴더 `release/capture-1.41.0-final/`에 생성됩니다.

**1.33.2: 온라인 자막 창 닫기 수정** — NextPlayer의 온라인 자막 창과 이중 자막 패널 식별값 충돌을 수정했습니다. 닫기·Esc·재열기·포커스 복귀와 늦은 검색 응답 중 닫기를 검사합니다.

**1.33.1: 자막 로그인 오류 보완** — 검색을 계정 로그인과 분리했습니다. 다운로드에서 **계정 로그인 사용**만 끄면 저장된 아이디·비밀번호를 지우지 않고 API 키를 사용할 수 있습니다. [설정 방법](docs/ONLINE_AND_DUAL_SUBTITLES.md#1331-로그인-오류와-계정-보존).

**1.33.0: 공통 자막 설정·영상 폴더 저장** — OpenSubtitles API 키는 **설정 → OpenSubtitles 자막 다운로드**에서 관리합니다. 로컬·NAS 영상의 자막을 내려받아 적용하고 영상 옆에 SRT로 저장할 수 있습니다. 기존 파일은 덮어쓰지 않으며, 저장 실패 시 앱 보관본으로 다시 저장합니다. [사용 방법](docs/ONLINE_AND_DUAL_SUBTITLES.md).

**1.32.0: Plex 연속 스크롤·품질 개선** — Plex 작품을 아래로 계속 스크롤해 이어 봅니다. 출력 덮어쓰기 방지·지연 NAS 인증 보호·재생 소스 전환·로그/DB 오류 처리·자막 표시 선택 보존을 개선했습니다. [종합 검토 결과와 남은 우선순위](docs/QUALITY_REVIEW_2026-11-29.md). 기존 NAS 재생·번역 설정·편집/압축 흐름을 유지합니다.

**1.30.1: 유튜브 주소 자동 붙여넣기** — 유튜브 화면 진입·창 복귀·주소창 포커스 시 클립보드의 유효한 영상 링크를 채웁니다. 직접 입력한 주소는 유지하며 재생 준비 버튼으로 연결합니다.

**1.30.0: 온라인 자막·이중 번역 자막** — OpenSubtitles 검색·다운로드·적용과 원문/번역 동시 표시를 추가했습니다. 자막별 위치, 위아래 맞바꾸기, 번역 언어 전환을 지원하며 브라우저와 NextPlayer에 연결했습니다. 외부 서비스는 기본 꺼짐이며 사용자 API 키가 필요합니다. [사용 방법·지원 범위](docs/ONLINE_AND_DUAL_SUBTITLES.md).

**1.28.0: 나의 영상 컬렉션** — NAS·PC 영상을 포스터 중심으로 관리하고, 영화 정보·장르·시청 목록·감상 완료·네이티브 이어보기를 지원합니다. 로컬 NFO/포스터 일괄 읽기와 선택형 TMDB 검색을 추가했습니다. [사용 방법](docs/NAS_FILE_MANAGER.md#영상-컬렉션-1280).

**1.27.1: NAS 드래그 이동** — 파일·폴더·다중 선택을 폴더 목록, 트리, 상단 경로에 끌어놓아 이동합니다. Ctrl+드롭은 복사합니다. [사용 방법](docs/NAS_FILE_MANAGER.md).

**1.27.0: NAS 파일 관리** — 폴더 트리·다중 선택·복사/이동·업로드/다운로드·이름 변경·복구함을 추가했습니다. [사용 방법·검증 경계](docs/NAS_FILE_MANAGER.md).

**1.26.1: 전체 화면 감상** — NextPlayer 전체 화면에서 상·하단 컨트롤을 숨기고, 마우스를 움직이면 영상 위에 반투명으로 표시합니다. [동작·캡처·검증](docs/PLAYER_FULLSCREEN.md).

**1.26.0: NAS 로그인 정보 보관** — NAS별 아이디·비밀번호 입력, Windows 암호화 저장, 수정·삭제를 지원합니다. [사용 방법·검증 범위](docs/NAS_CREDENTIALS.md).

**1.25.1: 배포 용량 절감** — 중복 FFmpeg와 미사용 실험용 엔진을 배포에서 제외해 Windows 설치 파일을 약 343MB에서 247MB로 줄였습니다. [용량 비교·검증](docs/PACKAGE_SIZE.md).

**1.25.0: 앱 비밀번호·빈 작업 공간** — 설정에서 일반/가짜 비밀번호를 지정할 수 있습니다. 유튜브 연결 상태·오류 안내·재연결과 재생 제어도 보완했습니다. [사용 방법과 검증 범위](docs/PRIVACY_AND_YOUTUBE.md).

**1.24.1: 실제 플레이어 작업 공간** — 영상 선택창이 플레이어 안에서 열리고, 선택한 영상의 감상·배속·자막·재생 목록을 같은 화면에서 사용합니다. [선택·재생 흐름과 검증](docs/PLAYER_WORKSPACE.md).

**1.24.0: 작업 공간 재설계** — 그룹별 탐색, 공통 디자인 토큰, 필요할 때 펼치는 상세 옵션과 기능별 화면 로딩을 적용했습니다. [화면·검증](docs/UI_REDESIGN.md), [UI 구조·확장 계약](docs/UI_ARCHITECTURE.md).

**1.23.0: 내부망 NAS 연결** — 상단 **NAS** 탭에서 `\\NAS주소\공유폴더`를 등록해 탐색·재생하거나 라이브러리에 추가할 수 있습니다. 인증은 Windows 로그인을 사용합니다. [사용 방법·검증](docs/NAS_INTEGRATION.md).

**1.22.0부터 NextPlayer 고급 재생을 VideoSlim Desktop에 통합했습니다.** 라이브러리의 **고급 플레이어로 재생**, 상단 **플레이어** 탭, **F5 재생 환경설정**을 사용하세요. [통합 구조·검증](docs/NEXTPLAYER_INTEGRATION.md), [재생 모듈 소스](NextPlayer/README.md).

여러 형식의 영상을 로컬에서 분석하고, 선택한 조건 안에서 파일 크기를 줄이는 Windows 데스크톱 앱입니다.
영상은 인터넷으로 업로드하지 않으며, 원본은 어떤 경우에도 덮어쓰거나 삭제하지 않습니다.

> **현재 상태**: 1~5단계 중 모든 항목을 완료하지는 못했습니다. 구현 상태와 미구현 목록은
> [docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md) 를 보세요.
> Windows 빌드에는 FFmpeg 6.0 (GPL v3) 이 번들됩니다. 배포자는 GPL 소스 제공 의무를 이행해야 하며,
> 설치 파일은 서명되지 않습니다. 설치 파일은 Windows 또는 wine(32·64비트)이 있는 Linux 에서 만듭니다.

## 주요 기능

**통합 고급 플레이어 (1.22.0)**: 라이브러리 영상 선택을 NextPlayer의 영상·오디오 재생 창과 연결합니다. VideoSlim에서 창 재사용·재생/일시정지·정지·시간 탐색·배속·볼륨·음소거·고급 제어·F5 환경설정을 조작할 수 있습니다. 자막·A-B·북마크·정밀 프레임 분석은 통합 재생 창에서 제공합니다. 앱 종료 시 자신이 시작한 창과 미디어 작업을 함께 정리하며 Windows 설치·포터블 패키지에 .NET·VLC·FFmpeg를 포함합니다.

- **미디어 라이브러리 (1.1.0)**: 폴더 등록·인덱싱, 썸네일 그리드와 스크럽, 평점·라벨·태그·필터, 중복 후보, 압축 대기열 연결
- **재생 미리보기**: 직접 재생 → 프레임 보기 → 변환본 순서의 폴백, 원본·결과 비교(나란히·전환·와이프·확대), 설정 미리보기(구간 실제 인코딩)

- 파일 선택, 다중 선택, 드래그앤드롭, 폴더 추가(하위 폴더 포함 선택)
- ffprobe 기반 분석: 코덱, 해상도, 픽셀 포맷, 비트 심도, 색 정보, HDR, 회전, 트랙별 처리 정책
- 압축 모드: 원본 유지(재인코딩 없음), 고품질 자동(기본), 빠른 압축, 목표 용량(MiB, 2-pass)
- 샘플 품질 추천: 짧은 구간 여러 곳을 SSIM 으로 비교해 CRF 를 제안 (샘플 평가임을 명시)
- 작업 큐: 동시 인코딩 1개, 순서 변경, 취소, 재시도, 일시정지(현재 작업 완료 후 중지)
- **영상 편집 (1.4.0)**: 타임라인에 클립 이어 붙이기·분할·구간·속도·회전·색 보정·손떨림 보정·전환·텍스트·배경 음악·워터마크, 미리보기 렌더와 내보내기(새 파일). 실시간 효과 미리보기·키프레임·PiP·자동 자막은 없음
- **이미지 편집 (1.3.0)**: 자르기·회전·뒤집기·미세 회전·크기 조정, 화질 보정(선명하게·노이즈 제거·밝기/대비/채도/감마·자동 레벨, FFmpeg 필터이며 AI 아님), 화면 캡처. 원본은 수정하지 않고 새 파일로 저장
- 외부 자막 자동 감지 (1.2.0): 같은 폴더의 `영상.srt`, `영상.ko.srt` 등을 찾아 결과에 포함 (CP949·UTF-16 자막도 UTF-8 로 변환해 포함, 원본은 수정하지 않음)
- 결과 검증 후 같은 폴더에 확정 저장, 결과가 더 크면 `no_savings` 로 표시
- 재실행 시 중단된 작업 감지, SQLite 이력, 로그 내보내기(경로 마스킹 옵션)

## 요구 사항

- Windows 11 x64 (우선 지원). 개발은 Linux 컨테이너에서도 가능합니다.
- Node.js 22.13 이상 (Electron 44 는 번들 Node 24 를 사용합니다)
- Windows 고급 재생 모듈 개발·게시: .NET 10 SDK. 최종 설치본은 런타임을 포함합니다.
- FFmpeg 5.1 이상 (`ffmpeg`, `ffprobe`). 설정에서 경로를 지정하거나 PATH 에 두세요.
  - 소프트웨어 인코더 `libx264`, `libx265` 가 포함된 빌드가 필요합니다.

## 개발 환경 실행

```bash
npm ci                 # package-lock.json 기준으로 정확히 설치
npm run build:player   # Windows: NextPlayer 소스 게시·스테이징 (.NET 10 SDK 필요)
npm run dev            # Electron 개발 실행 (electron-vite)
```

## 검사와 테스트

```bash
npm run typecheck      # main/preload 와 renderer 타입 검사
npm run lint           # ESLint (strict type-checked)
npm run format:check   # Prettier
npm test               # 단위 + 통합 (실제 FFmpeg 사용, 픽스처 자동 생성)
npm run test:e2e       # Electron E2E (빌드 후 실행, Linux 에서는 xvfb-run 사용)
npm run fixtures       # 테스트 합성 영상만 생성 (tests/fixtures/generated/, 커밋 제외)
```

테스트 구성:

- `tests/unit/`: 정책, 상태 전이, 파싱, 파일 확정, 샘플 판정, 하드웨어 인자
- `tests/integration/`: 실제 FFmpeg 로 분석·압축·검증·취소·복구·추천·CPU 대체
- `tests/e2e/`: Electron 창에서 파일 추가 → 분석 → 시작 → 확정 → 이력 확인, 패키지 앱 스모크

결과와 미검증 범위는 [docs/TEST_REPORT.md](docs/TEST_REPORT.md) 에 있습니다.

## 빌드와 패키징

```bash
npm run build          # out/ 에 main, preload, renderer 빌드
npm run pack:linux-dir # Linux 패키지 (파이프라인 검증용)
npm run fetch:ffmpeg    # FFmpeg 6.0 Windows 바이너리를 SHA-256 검증 후 resources/binaries/win32-x64 에 배치
npm run pack:win         # Windows에서 네이티브/NextPlayer 소스를 빌드한 뒤 NSIS·포터블 생성
npm run verify:win       # 생성된 설치 파일·포터블을 7z 로 해부해 페이로드·FFmpeg 해시·라이선스·버전 정보 확인
node scripts/gen-licenses.mjs   # 제3자 라이선스 고지 재생성
python3 scripts/gen-icon.py     # 앱 아이콘 재생성 (build/icon.png, build/icon.ico; PIL 필요)
```

`release/` 에 `VideoSlim Desktop-Setup-<버전>-x64.exe` 와 `VideoSlim Desktop-Portable-<버전>-x64.exe` 가 생성됩니다. 배포 전 체크리스트는 [docs/RELEASE_CHECKLIST.md](docs/RELEASE_CHECKLIST.md) 를 따르세요.

## 프로젝트 구조

```
src/main/          Electron 메인: ipc, services, repositories, database, platform
src/preload/       contextBridge 로 노출하는 제한된 API
src/renderer/      React 화면 (components, pages, hooks, stores, styles)
src/shared/        도메인 타입, IPC 계약, zod 스키마 (메인과 렌더러 공유)
resources/         번들 바이너리 위치(binaries), 라이선스(licenses)
tests/             unit, integration, e2e, fixtures
docs/              아키텍처, 압축 정책, 지원 형식, DB 스키마, 테스트 결과, 구현 상태, 배포 체크리스트
scripts/           라이선스 고지 생성
```

## 문서

- [아키텍처](docs/ARCHITECTURE.md)
- [압축 정책](docs/COMPRESSION_POLICY.md)
- [지원 형식과 제한](docs/SUPPORT_MATRIX.md)
- [구현 상태와 미구현 목록](docs/IMPLEMENTATION_STATUS.md)
- [DB 스키마와 마이그레이션](docs/DB_SCHEMA.md)
- [테스트 결과](docs/TEST_REPORT.md)
- [배포 체크리스트](docs/RELEASE_CHECKLIST.md)
- [릴리스 노트](docs/RELEASE_NOTES.md)
- [벤치마크: 미디어 관리·미리보기](docs/BENCHMARK_MEDIA_MANAGEMENT.md)
- [계획: 미디어 라이브러리](docs/PLAN_MEDIA_LIBRARY.md)
- [제3자 라이선스 고지](resources/licenses/THIRD_PARTY_NOTICES.md)

## 기술 선택

| 영역   | 선택                           | 이유                                           |
| ------ | ------------------------------ | ---------------------------------------------- |
| 앱 셸  | Electron 44                    | Windows 우선, macOS 확장 고려                  |
| 빌드   | electron-vite 6, Vite 8        | 메인·프리로드·렌더러를 하나의 설정으로 관리    |
| UI     | React 19, Tailwind 4           | 상태 관리 라이브러리 없이 구독형 스토어로 충분 |
| 검증   | zod 4                          | 메인이 렌더러 요청을 신뢰하지 않고 검사        |
| DB     | Node 내장 `node:sqlite`        | 네이티브 ABI 재빌드 불필요                     |
| 영상   | FFmpeg / ffprobe 별도 프로세스 | shell 없이 인자 배열로 실행                    |
| 테스트 | Vitest, Playwright(Electron)   | 실제 FFmpeg 와 실제 Electron 창으로 검증       |

## 라이선스

이 저장소에는 아직 프로젝트 라이선스 파일이 없습니다. 배포 전에 결정해야 합니다.
제3자 구성요소의 목록은 `resources/licenses/THIRD_PARTY_NOTICES.md` 에 있습니다.
