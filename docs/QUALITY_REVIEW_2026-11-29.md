# VideoSlim Desktop 종합 품질 검토 — 2026-11-29

## 범위와 완료 기준

이번 검토는 기존 Electron/React·SQLite·FFmpeg·NextPlayer 구조를 유지하면서, 진행 중인 Plex 연속 스크롤을 완성하고 공유 경로의 확인된 결함을 수정하는 1차 품질 개선이다. 전체 코드를 무결하다고 인증하는 보안 감사나 모든 장치/포맷의 지원 선언이 아니다.

완료 기준은 아래 수정 항목의 재현/회귀 검사, 실제 FFmpeg와 네이티브 경로의 통합 검사, 타입/린트/빌드, 검토 결과와 미검증 범위 기록이다. 기존 사용자 변경과 실사용 DB·계정·원본 파일을 보존한다. 외부 게시나 실제 설치는 별도 작업이다.

## 현재 구조와 판단

| 영역 | 책임/근거 | 판단 |
| --- | --- | --- |
| Renderer | `src/renderer/app`, 기능별 React 컴포넌트·상태 모델 | 화면 전환과 재생 소스 준비를 공통 지점에서 처리해야 한다. UI 프레임워크 전면 교체 근거는 없다. |
| Main/IPC | `src/main/ipc/registerIpc.ts`, shared 계약·Zod·송신자/인증 세대 검사 | 중앙 경계는 유지한다. 결과를 가리는 검사와 부수 효과 실행 전 검사는 각각 필요하다. |
| 저장 | `database/Database.ts`, migrations, repositories | SQLite 단일 사용자 데스크톱 구조를 유지한다. MS SQL Server·ERP/회계 기능은 현재 제품 범위와 무관하다. |
| 변환/편집 | FFmpeg 실행 파일·JobRunner·각 편집 서비스 | 출력 검증 뒤 확정하는 기존 흐름을 유지하고 확정의 덮어쓰기 경합을 수정한다. |
| 재생 | Chromium 브라우저 경로와 NextPlayer의 WPF/LibVLC 경로 | 별도 경로다. GPU 인코더 탐지를 GPU 디코딩 검증으로 해석하지 않는다. |
| 확장 네이티브 | `native/potx`, NativePlayerService | 향후 C++ 경로와 현재 기본 배포의 NextPlayer를 구분한다. 이번에 C++ 엔진을 새로 검증하지 않는다. |
| 외부 서비스 | Plex·자막 제공자·Google·영화 정보 서비스 | 연결 설정과 키 저장은 공통 설정/메인에 둔다. API 키를 Renderer에 돌려주지 않는다. |

## 발견과 조치

| ID / 우선순위 | 분류·근거 | 사용자 영향 | 조치와 검증 |
| --- | --- | --- | --- |
| Q01 / P0 | 확인된 결함. `FileFinalizeService.finalizeFile`의 링크 미지원 대체 경로가 존재 확인 후 rename을 수행했다. 임시 파일과 링크 실패/오래된 존재 확인을 주입한 회귀 검사에서 경쟁 파일이 있어도 확정이 성공하는 것을 재현했다. 실제 사용자 손상 신고를 확인한 것은 아니다. | 출력 이름을 다른 프로세스가 동시에 만들면 기존 파일을 덮어쓸 수 있다. | `COPYFILE_EXCL`로 대상이 없을 때만 생성하고 충돌을 명시적으로 실패시킨다. 링크/대체 복사를 비동기로 처리하고 변환·영상 편집·이미지 편집·구간 내보내기에서 완료를 기다린다. 실제 exFAT 장치 검증은 별도다. |
| Q02 / P1 | 확인된 결함. `nas:play` 대기 중 잠금→재인증 후 응답을 해제하면 결과는 차단되어도 `player.open`이 호출되는 회귀 검사가 수정 전 실패했다. | 이전 인증 세대의 지연 요청이 새 재생을 시작할 수 있다. | NAS 경로 조회 전 세대를 캡처하고 후속 재생·라이브러리 추가·탐색기 실행 전에 검증한다. 재생 내부 비동기 단계에도 같은 검증을 전달한다. 업로드/다운로드 대화상자 이후에도 검증한다. |
| Q03 / P1 | 확인된 결함. `Logger.write`의 콘솔 출력 예외가 밖으로 전파되는 검사와 비동기 EPIPE 스트림 검사를 추가했다. 동기 출력 예외 회귀는 수정 전 실패했다. 과거 실제 EPIPE 기록도 AGENTS.md에 있다. | 콘솔 파이프가 닫힌 실행 환경에서 로깅 때문에 앱 흐름이 실패할 수 있다. | 선택적 콘솔 출력을 공유 스트림 상태로 관리하고 동기/비동기 오류 후 콘솔 출력만 중지한다. 파일 로그는 계속 보관한다. 스트림마다 오류 리스너를 중복 등록하지 않는다. |
| Q04 / P1 | 확인된 결함. NAS 재생 후 라이브러리 화면의 '플레이어에서 열기'를 선택하는 새 화면 검사에서 종료 호출 수가 기대 2/실제 1로 실패했다. | 브라우저와 전용 플레이어가 동시에 재생될 수 있다. | `App.move`가 비동기 준비를 기다리도록 하고 공통 라이브러리 재생 진입에서 실제 네이티브 상태를 확인해 종료한 뒤 소스를 전환한다. 미저장 편집 이동 보호를 유지한다. |
| Q05 / P2 | 확인된 결함. 최신 스키마를 가진 임시 DB로 시작을 거부할 때 `close` 호출이 0회인 회귀 검사가 수정 전 실패했다. | 초기화 실패 경로에서 DB 핸들을 불필요하게 유지한다. | 초기화 오류에서 연결을 닫고 최초 오류를 보존한다. 거부된 DB의 `user_version`이 변하지 않는 것도 검사한다. |
| Q06 / P2 | 확인된 코드상 결함. 자막 '배치 초기화'가 `defaultDualLayout`의 표시 플래그까지 적용했다. 수정 전 화면 실패 기록은 별도로 남기지 않았다. | 꺼 둔 번역 표시/원문 표시 선택이 배치 초기화로 바뀌고 번역 요청이 다시 시작될 수 있다. | 표시 여부·대상 언어·활성 상태는 유지하고 배치만 초기화한다. 번역 숨김 후 배치 초기화·새 요청 중지·원문 유지 화면 검사를 보강했다. |
| Q07 / P2 | 개선 필요/회귀 위험. 기존 Plex 항목 1,000개 보관 한도는 누적 스크롤의 초기 항목을 만료시킨다. `PlexService`와 1,500개 추가 후 첫 항목 재생 검사로 경계를 확인한다. | 많이 내려간 후 처음 작품의 재생/감상 상태 작업이 실패할 수 있다. | 전체 메타데이터/파일 경로를 capability에 중복 보관하지 않고 식별자·유형·지문·검증한 포스터 경로만 보관한다. 보관 상한은 50,000개로 명시적으로 제한한다. 변경된 GUID/유형은 다시 검증한다. |
| Q08 / P2 | 진행 중 기능 완성. `PlexPage`의 페이지 교체 상태를 별도 `usePlexFeed`로 분리했다. | 기존에는 페이지 버튼을 눌러야 다음 작품을 볼 수 있었다. | 스크롤로 24개씩 누적하고 한 요청씩 실행한다. 라이브러리/검색/시즌 전환의 이전 응답을 폐기하고 중복 ID·진행하지 않는 커서를 중단한다. 오류 시 기존 카드와 다음 위치를 유지해 수동 재시도한다. 감상 완료 변경으로 목록 전체를 초기화하지 않는다. |
| Q09 / P3 | 검사 구성 결함. 전체 ESLint가 NextPlayer 게시본/bin의 LibVLC 배포용 JS까지 검사해 수천 개의 외부 코드 진단을 생성했다. 이를 앱 소스 버그 수로 취급하지 않는다. | 실제 소스의 검사 결과를 파악하기 어렵다. | 정확한 산출물 디렉터리만 제외하고 소스·테스트·스크립트 검사는 유지한다. scratchpad는 별도 `--ignore-pattern 'scratchpad/**'`로 제외한다. |

## 보존한 경계와 설계 결정

- Plex 피드·관찰자·포스터 큐를 화면 수명에 묶고 요청 결과를 조회 조건에 연결한다. 포스터는 화면 근처에서 요청하고 동시 요청 2개, 대기 72개를 유지한다. 메인의 포스터 파일/토큰 LRU와 응답 크기·시간 제한은 유지한다.
- NAS는 기존 등록·암호화 계정·내부 주소/공유 루트/실제 파일 검사 서비스를 재사용한다. 원본을 복사해 재생하거나 별도 계정 저장소를 만들지 않는다.
- 잠금/가짜 화면의 중앙 송신자·프레임·인증 세대 차단을 유지한다. 이번 수정은 지연된 결과 반환뿐 아니라 새 부수 효과 실행도 막는 범위를 보강한다.
- 확정 대상의 배타적 복사는 덮어쓰기를 막는다. 링크와 달리 복사 도중 외부 프로세스에 최종 이름이 보일 수 있으며, 링크 미지원/대용량 매체의 실측은 별도다. 앱은 복사 완료 전 성공으로 처리하지 않는다.
- DB migration 트랜잭션, 외래 키·busy timeout, 원본 보호·출력 검증과 기존 사용자 설정을 유지한다. 실사용 DB를 테스트 입력으로 수정하지 않는다.
- 재생·자막 지원 안내는 현재 Chromium/LibVLC/FFmpeg 경로를 기준으로 한다. 음성 STT·이미지 자막 OCR·ASIO·HDR 정확도를 구현/검증 완료로 확대 해석하지 않는다.

## 검증 기록

수정 전 실패 근거는 로컬 검증 로그 `scratchpad/quality-before.log`, `quality-db-before.log`, `quality-finalize-before.log`, `quality-e2e-initial.log`에 남겼다. 최초 통합 실행은 테스트 조립의 FFmpeg 탐지 경로가 준비되지 않아 중단했다. 원본 설정을 바꾸는 대신 테스트 helper가 지정된 도구 디렉터리와 Windows 실행 파일 확장자를 사용하도록 수정했다.

최종 실행 결과와 배포 여부는 아래에 기록한다. 모의 Plex/번역 응답과 합성 영상 검사는 실제 제공자 계정·모든 NAS 장치 검증과 구분한다.

- Node/Web TypeScript와 자체 소스 ESLint 통과. 게시본의 외부 LibVLC JS 및 scratchpad는 위에 명시한 범위로 제외했다.
- 현재 소스 전체 단위 테스트 **416개 통과, 55개 파일**. 이전 릴리스 개수를 가져온 결과가 아니다.
- 실제 FFmpeg·SQLite·편집/이미지·구간 내보내기·큐·NAS 대체 환경·NextPlayer·MKV 통합 테스트 **43개 통과, 1개 건너뜀, 9개 파일**. 건너뜀은 명시적 SMB 입력 환경 변수가 없는 실장치 선택 검사다.
- NextPlayer 현재 소스 단위 테스트 **44개 통과**. 이번 작업에서 네이티브 엔진 소스나 디코딩 알고리즘은 변경하지 않았다.
- 초기 화면 검사 **21개 통과, 1개 실패**에서 Q04를 재현했다. 이 실패를 숨기지 않고 수정 후 다시 검사한다. 이후 최종 화면/패키지 결과는 아래에 별도로 기록한다.

### 최종 실행 및 배포 결과

- 수정 후 재생 전환·편집 자동 저장/이동 취소·잠금/가짜 화면 개발 검사 **11개 통과**.
- Windows 1.32.0 패키지 앱에서 **48개 통과**: Plex 6, 온라인/이중 자막 8, 플레이어 8, 실제 NAS 재생 1, 잠금 1, NAS 파일 관리 8, 컬렉션 6, 편집 저장 2, 유튜브 7, 실제 네이티브 재생 1.
- 실제 NAS 검사는 기존 Windows SMB 연결을 사용해 임시 앱 프로필에서 지정 영상을 읽어 재생하고 영상/기본 오디오 출력 버퍼 카운터 증가를 확인했다. 스피커 청취·모든 코덱·실제 Plex/Google/TMDB 제공자 계정 호출 검증으로 확대하지 않는다.
- 패키지 검사 PATH에는 개발 FFmpeg를 추가하지 않았다. 합성 입력 생성용 절대 도구 환경 변수만 지정하고 앱은 배포 리소스의 도구를 탐지했다.
- 빌드/실행 경계: 소스 빌드 성공, 자체 포함 NextPlayer 0.2.7을 포함한 `win-unpacked` 앱 실행 성공. 실제 설치 마법사·외부 게시·코드 서명은 수행하지 않았다.
- 배포 폴더: `release/quality-1.32.0/`. 설치형 247,115,167바이트, 포터블 246,852,344바이트. 각 파일의 SHA-256 sidecar를 제공한다.
- 설치형·포터블을 각각 풀어 이번 `app.asar`, 전체 NextPlayer 게시 모듈, FFmpeg·라이선스 포함/무결성과 중복 도구 제외 규칙을 확인했다. 두 아카이브 모두 검증 통과했다.

주요 재현 명령은 로컬 Node/FFmpeg 환경 구성 후 `npm.cmd run typecheck`, `node node_modules/eslint/bin/eslint.js . --ignore-pattern 'scratchpad/**'`, `node node_modules/vitest/vitest.mjs run tests/unit`이다. 통합 검사는 pipeline/queue/library/videoEdit/imageEdit/rangeExport/nas/nextPlayer/mkvPlayback 9개 파일을 선택했다. 패키지 화면 검사는 `playwright.config.ts`와 위 10개 suite를 사용했다. 실제 NAS 검사는 `VIDEOSLIM_LIVE_NAS_ROOT`와 `VIDEOSLIM_LIVE_NAS_VIDEO`의 명시적 opt-in을 요구한다.

## 남은 우선순위 후속 처리 (2026-11-29)

이번 후속 범위는 공통 재생 요청 조정, 종료 합류, 대규모 Plex 렌더링, DB 백업·손상 격리·조회 인덱스, 온라인 보안 조회와 IPC 분리다. 이전 1.32.0 배포 파일은 이번 변경을 포함하지 않는다. 아래 검증은 이번 실행 결과이며 앞 절의 1차 결과와 구분한다.

| 우선순위 | 후속 조치와 근거 | 상태 / 남은 경계 |
| --- | --- | --- |
| P1 재생 요청 순서 | PlaybackCoordinator에서 NAS·Plex·컬렉션·직접 열기를 준비 전에 예약한다. 네이티브 열기는 직렬화하고 새 요청·닫기·인증 변경을 열기/이어보기 전에 재검사한다. 브라우저 전환은 자식 프로세스가 없어도 닫기를 보내며 Renderer의 이전 전환 결과도 폐기한다. | 구현. 느린 NAS 이후 새 영상/닫기와 잠금·재인증 IPC 회귀, 큐 직렬화 검사를 추가했다. |
| P1 종료 합류 | OperationScope가 서비스 진입을 닫고 이미 시작된 비동기 작업을 추적한다. VideoEditService는 렌더/무손실 합치기 작업을 보관하고 취소 후 합류한다. 신규 렌더 진입을 막으며 DB는 서비스 작업과 렌더 완료 후 닫는다. OS 파일 대화상자 자체를 종료 대기 대상으로 묶지 않는다. | 구현. 지연 저장 완료 전에 DB 종료 단계로 넘어가지 않는 검사와 실패한 작업의 대기 해제 검사를 추가했다. 모든 물리 디스크 장애·강제 전원 종료의 보장은 아니다. |
| P2 Plex 대규모 목록 | 120개 초과 목록은 화면 주변 행만 렌더링한다. 10,000개 처음/끝/되돌아오기/키보드 이동을 실제 Electron에서 검사했다. 실제 내부 스크롤 영역을 관찰하도록 포스터/추가 로딩도 보완했다. | 구현·측정. 최초 실패를 보존하고 수정 후 Plex 7개 검사 통과. 최종 Windows 검증 패키지 한 환경에서 25개 카드, 왕복 161ms, Renderer JS 힙 18,453,292바이트를 측정했다. 전체 앱 RSS나 지속 프레임률·모든 화면 크기 보장이 아니다. 10,000개 응답은 Renderer 성능용 합성 IPC이며 실제 PMS의 전체 목록 검증과 구분한다. |
| P2 DB 복구·조회 | 스키마 업그레이드 전에 VACUUM INTO로 WAL의 커밋 내용까지 스냅샷을 만들고 quick_check 성공 후 진행한다. 손상 JSON/구조는 프로젝트별로 표시·열기 차단하고 원문 레코드를 보존한다. 정상 프로젝트는 계속 표시한다. migration 7은 프로젝트 정렬과 루트별 누락 제외 집계 인덱스를 추가한다. | 구현. 이전 스키마·WAL 데이터 복구 가능성과 EXPLAIN QUERY PLAN 인덱스 사용을 검사했다. 내용이 손상된 문서의 자동 추정 복원·복구 UI는 구현하지 않았다. |
| P2 파일·연결 장애 | NAS 복사 중 EACCES·ENETUNREACH를 주입해 실패 상태·원본 보존·임시 폴더 정리를 검사했다. 기존 내부망/DNS·타임아웃·취소·동명 보호 회귀도 다시 실행했다. | 자동 검사 완료. 실제 exFAT·SMB 단절·Windows 계정 충돌·운영 DNS 변경은 장치 검증 대기. |
| P2 영상·오디오 정확성 | 장치/스트림 정보를 비밀값 없이 수집하는 collect-media-environment.ps1과 검증 행렬을 추가했다. 이 PC의 GT 750M 및 오디오 장치 정보 수집 성공. | 실제 HDR·GPU별 디코딩·다채널 스피커 청취는 미검증. 장치 목록만으로 지원을 선언하지 않는다. |
| P2 배포 운영 | npm 공식 온라인 조회에서 minimatch 권고 1종의 전이 영향 14개를 확인했다. 수정 버전 11.0.1을 override로 고정한 후 재조회 0건. verify-release.ps1은 파일명·SHA-256·선택적 Authenticode 필수 검사를 수행한다. | 온라인 의존성 검증·배포 게이트 구현. 기존 EXE 2개 해시 성공, 미서명 확인 및 서명 필수 시 실패 확인. 서명 인증서·업데이트 게시 서버가 없으므로 코드 서명·자동 업데이트/자동 롤백·실제 설치는 미완료. |
| P3 IPC 분리 | Plex, subtitle, cinema, NAS, player 도메인 팩터리로 분리했다. shared 계약으로 핸들러 누락을 타입 검사하며 중앙 sender/frame/schema/auth epoch 검증과 안전한 오류 변환을 유지한다. | 구현. 동작 변경과 구조 정리를 분리해 검증한다. 나머지 편집/작업 IPC도 필요에 따라 같은 방식으로 분리할 수 있다. |

장치 검사와 수동 복구 절차는 [QUALITY_VALIDATION_MATRIX.md](QUALITY_VALIDATION_MATRIX.md)에 기록했다. 자동 업데이트 신뢰·서명 인증서·실물 장치처럼 현재 제공되지 않은 조건을 완료로 표시하지 않는다. 실사용 DB·설정·원본은 변경하지 않았으며, 테스트는 임시 프로필/합성 입력을 사용했다.

### 후속 실행 검증

- 최종 전체 단위 검사: **431개 통과, 59개 파일**. NAS 장애 주입, 재생 조정, 종료 합류, DB 복구·인덱스 검사를 포함한다.
- 선택한 실제 FFmpeg/SQLite/네이티브 통합 검사: **35개 통과, 1개 opt-in SMB 검사 건너뜀, 7개 파일**. 최종 구조 변경 후의 추가 실행 결과는 아래에 덧붙인다.
- 초기 Electron 검사: **17개 통과, 1개 실패**. 실패한 10,000개 목록 끝 접근은 내부 스크롤 영역 관찰 수정 후 **Plex 7개 모두 통과**했다. 초기 실패를 최종 성공 개수에 중복 합산하지 않는다.
- npm 공식 온라인 재조회: **info/low/moderate/high/critical 모두 0건**. 이는 조회 시점의 npm 권고 범위이며 무취약성 인증이 아니다.
- 로그: scratchpad/remaining-unit-complete.log, remaining-integration.log, remaining-e2e.log, remaining-plex-final.log, remaining-plex-10000.json, remaining-npm-audit-final.json, remaining-release-gate.log, remaining-signature-required.log. scratchpad는 로컬 검증 자료이며 배포 산출물은 아니다.

- 최종 Node/Web 타입 검사, 전체 소스 ESLint(scratchpad·생성물 제외), 변경 소스 Prettier 검사, Electron 소스 빌드 모두 통과했다. npm override 적용 후 electron-builder의 Windows unpacked 패키징도 성공했다.
- 최종 Windows 검증 패키지에서 **49개 화면 검사 모두 통과**: 컬렉션 6, 편집 2, NAS 파일 관리 8, 실제 네이티브 재생 1, 온라인/이중 자막 8, 실제 NAS 재생 1, 플레이어 8, Plex 7, 잠금 1, YouTube 7. 별도 임시 프로필을 사용했으며 PATH에는 개발용 FFmpeg를 넣지 않았다. 합성 입력 생성에는 명시한 도구 경로를 사용했다.
- 검증 실행본: release/quality-followup-final/win-unpacked/VideoSlim Desktop.exe. 소스 버전 표기는 1.32.0을 유지하는 내부 검증본이며 기존 quality-1.32.0 설치형·포터블 릴리스를 갱신한 것이 아니다. 새 설치형/포터블 생성·실제 설치·코드 서명·외부 게시는 수행하지 않았다.
- 추가 로그: scratchpad/remaining-types-complete.log, remaining-lint-complete.log, remaining-format-check.log, remaining-build-final.log, remaining-pack-dir.log, remaining-packaged-e2e.log.

- 최종 소스의 FFmpeg/SQLite/LibVLC 통합 검사는 **36개 통과, 1개 opt-in SMB 검사 건너뜀, 8개 파일**이다. 추가된 MKV 검사는 H.264/AAC 및 HEVC 10비트/EAC3·자막의 실제 재생 프레임과 오디오 출력을 확인했다. HDR·스피커 다채널 정확성을 대신하지 않는다. 로그: scratchpad/remaining-integration-final.log.
- 검증 운영 실패도 기록한다. Renderer의 마지막 요청 무효화 보강 후 기존 검증 디렉터리를 갱신하다 DLL 잠금으로 패키징이 실패했고, 종료 코드 확인 전에 시작된 검사에서는 불완전한 배포 리소스로 실행 오류 4개 및 미실행 7개가 발생했다(remaining-pack-dir.log, remaining-handoff-final.log). 이를 앱 소스 회귀나 정상 패키지 결과로 해석하지 않는다. 기존 검증 폴더에는 INCOMPLETE 표시를 남겼다. 새 quality-followup-final 디렉터리의 패키징 종료 코드 0을 확인한 뒤 전체 화면 검사를 다시 수행한다. 운영 규칙은 실행 중인 디렉터리를 갱신하지 않고 새 디렉터리에 만들며 패키징 성공 종료를 검사 시작의 선행 조건으로 삼는 것이다. 기존 정식 릴리스는 영향받지 않았다.

- 새 디렉터리의 최종 패키지에서 전체 **49개 화면 검사 모두 다시 통과(3.0분)**했다. 마지막 Renderer 무효화 보강이 포함된 실행본이다. 로그: scratchpad/remaining-packaged-final-verified.log. 실패했던 불완전한 폴더를 사용하지 않았다.
- 최종 app.asar의 main/preload/renderer 엔트리를 현재 out 빌드와 바이트 단위 비교해 모두 일치함을 확인했다. 로그: scratchpad/remaining-payload-final.log. 검증 폴더: release/quality-followup-final/win-unpacked/. 이 확인은 새 설치형/포터블의 아카이브 검사를 대신하지 않는다.

### 현재 남아 있는 항목

1. 실제 exFAT·SMB 단절·권한/계정/DNS 장애 환경에서의 장치 검사. 합성 실패 주입은 완료했다.
2. HDR 출력·GPU별 하드웨어 디코딩·스피커 다채널 정확성 검사. 이번 HEVC10 재생 성공을 이 범위로 확대하지 않는다.
3. 코드 서명 인증서와 배포 서버 신뢰 정책을 전제로 한 자동 업데이트·업데이트 실패 후 롤백 및 실제 설치 검증. 현재는 서명/해시 게이트와 수동 복구 절차까지 제공한다.
4. 손상 프로젝트의 내용 복원과 전용 복구 UI. 현재는 개별 손상 표시·원문 보존·정상 프로젝트 사용과 마이그레이션 전 스냅샷 복구를 제공한다. 원문이 손상된 편집 내용을 임의로 복원하지 않는다.

## 2026-12-01 음악 폴더 추가와 온라인 화면 정리 — 소스/개발 빌드

- 음악 파일 화면의 ‘폴더 추가 · 하위 폴더 포함’에서 선택 폴더 전체를 비동기로 탐색한다. NAS 음악 선택 창에서는 현재 폴더 또는 선택한 폴더의 ‘폴더 전체 추가 · 하위 폴더 포함’을 사용한다. 등록 NAS 계정과 기존 공유 경계 검사를 재사용한다.
- 기존 목록과 재생 중인 곡의 ID/토큰/소스 URL을 유지하며 정규 경로로 중복을 제외한다. 폴더가 비거나 중복만 있으면 이전 목록을 그대로 둔다. 취소·잠금·새 파일 선택·실패 시 준비 중인 결과를 확정하지 않는다. 바로가기·junction과 선택 루트 밖의 파일은 따라가지 않는다.
- 폴더는 이름의 숫자를 고려해 정렬한다. 최대 5,000곡·100,000개 폴더 항목·깊이 64·60초 논리 탐색 제한을 둔다. OS/SMB의 진행 중인 파일 시스템 호출 자체를 강제로 종료하는 기능은 아니며 취소 검사는 해당 호출이 반환된 뒤에도 수행한다. 지원 확장자는 탐색 후보이며 코덱·비트 깊이 전체 지원 선언이 아니다.
- OTT·YouTube Music의 서비스 선택 후 주소/바로가기/큰 제목/안내를 자동으로 접는다. 얇은 표시줄의 ‘메뉴 펼치기’로 복구한다. ‘집중 보기’는 앱 좌측 탐색·상단 바·상태 바·뮤직 탭을 숨기며 ‘집중 보기 해제’로 복구한다. 브라우저 전체 화면은 기존 메뉴에 유지한다. WebContentsView의 표시 영역만 재측정하고 사이트나 로그인 세션을 새로 열지 않는다.
- 이번 실행: MusicFiles/NAS 단위 18개 통과. 실제 Electron GUI 15개 통과(34.4초): 음악/네이티브/라디오 7, 새 폴더·NAS UI·집중 보기 4, 온라인 보안/기록/세션/잠금 4. 합성 PCM16 48kHz mono 20초 음악의 실제 재생 시간·재생 중 상태·src 유지, 원본 SHA-256 유지, 하위 폴더·중복·취소·junction 차단을 검사했다. 내장 사이트는 모의 HTTPS 응답이며 실제 OTT 계정·DRM 재생을 검증하지 않았다. NAS UI는 모의 디렉터리와 로컬 실제 폴더 추가 경로를 연결한 검사이고 실제 SMB 장치 검사가 아니다.
- 개발 실행에는 로컬 Node와 번들 FFmpeg 디렉터리를 자식 환경 PATH에 넣고 ELECTRON_RUN_AS_NODE를 제거했다. tools:recheck의 ready=true를 확인했다. 초기 개발 실행에서 전역 도구 경고와 온라인 URL 오류를 단일 alert로 선택한 검사 오류를 분리하고 온라인 패널 안으로 검사 범위를 좁혔다. 이어진 테스트 재시작의 쿠키 미설정 실패를 확인된 세션 보존 버그로 보고하지 않는다.
- 타입 검사·변경 경로 ESLint·Electron 빌드 통과. 이번 변경으로 네이티브 오디오/FFmpeg 변환/DRM 엔진을 바꾸지 않았다. 기존 1.37.0 설치형·포터블 파일은 재생성하지 않았다. 새 패키지 실행·설치 성공으로 표현하지 않는다.
- 로그: scratchpad/music-folder-build.log, music-folder-viewing-final-e2e.log. 테스트: tests/unit/musicFiles.test.ts, tests/e2e/musicFoldersAndViewing.spec.ts, music.spec.ts, onlineBrowser.spec.ts.

## 2026-12-01 1.38.0 배포 빌드

배포 빌드/검증 (2026-12-01): Electron 앱 1.38.0, HongsPlayer 0.2.11 자체 포함 게시와 Windows NSIS/포터블 생성 모두 종료 코드 0. native 빌드에는 NU1900 경고 1개(패키지 취약성 데이터 조회 연결 실패), 오류 0개가 있었으며 취약성 조회 성공으로 표현하지 않는다. 현재 설치형·포터블의 모듈/FFmpeg/라이선스/app.asar 검증 통과, Main/Preload/UI 41개 파일이 현재 빌드와 바이트 일치했다.

실제 win-unpacked 배포본에서 화면 검사 4개 통과(10.6초): 폴더 재귀 추가·재생 유지·중복 제거, NAS 폴더 UI(모의 연결), OTT 영역 확대·세션 유지, YouTube Music 집중 보기·복원. app.isPackaged=true를 확인했고 개발 FFmpeg 디렉터리와 FFMPEG_PATH/FFPROBE_PATH 없이 tools:recheck ready=true를 확인했다. 합성 PCM16 48kHz mono 20초 음악과 모의 HTTPS 사이트를 사용했다. 실제 NAS 장치·실제 OTT 계정/DRM·설치 마법사·코드 서명·외부 게시는 미검증/미실행이다. 앞선 소스 단위 18개·화면 15개 결과를 이번 패키지 실행 개수로 재사용하지 않는다.

배포 폴더: release/music-folders-viewing-1.38.0/

- VideoSlim Desktop-Setup-1.38.0-x64.exe: 247222960바이트, SHA-256 FFC6E6E7D1251F1C70FF052C0D97E218374D25176B16B970D7EB83A005452A1B
- VideoSlim Desktop-Portable-1.38.0-x64.exe: 246960066바이트, SHA-256 896E2F585275ACE72593A050C05F3777FD796F8E98463AD353F5CB13CF085E31

.sha256 파일 포함. 로그: scratchpad/music-folders-release-typecheck.log, music-folders-release-build.log, music-folders-release-native.log, music-folders-release-package.log, music-folders-release-archive.log, music-folders-release-payload.log, music-folders-release-packaged-e2e.log.


## 2026-12-01 음악 시각화 — 미배포 소스/개발 빌드

음악 파일 화면의 EQ 바로 아래, 재생 목록 위에 전체 폭 Canvas 패널을 추가했다. 스펙트럼(80개 로그 대역·발광 막대·반사), 오로라(실제 대역을 잇는 4겹 곡선), 출력 파형 모드와 오로라 블루/앰버 로즈 색상을 제공한다. 기본 높이는 360px, 크게 보기는 560px(좁은 화면은 310/450px)이다. 색상/모드/크기/사용 여부를 바꿔도 파일 URL·재생 위치·AudioContext를 다시 만들지 않는다.

기존 AudioGraph의 EQ/DSP 이후 AnalyserNode 데이터를 읽기만 한다. 원래 오디오 연결, FFT 512와 음량계 설정을 유지했고 별도 출력이나 중복 MediaElementSource를 연결하지 않는다. 주요 주파수 표시는 최대 FFT 빈의 근사치이며 정밀 분석기/보정 측정기가 아니다. HongsPlayer 전용 창·온라인 OTT/YouTube Music 소리를 분석하는 기능은 아니다.

최대 30fps, 움직임 줄이기 설정은 최대 10fps로 제한한다. 화면 밖·숨긴 창·시각화 끄기·일시정지에서는 연속 rAF를 멈추고 Resize/Intersection 등의 일회성 다시 그리기만 허용한다. DPR은 1.5, 캔버스 내부 크기는 2400×1080 이하로 제한하며 배열을 재사용한다. 실제 장치의 장시간 CPU/GPU 벤치마크는 아니다.

이번 실행: 주파수 매핑/무음/감쇠 단위 검사 2개 통과. 개발 Electron 화면 검사 14개 통과(51.9초): 시각화 3·DSP 4·기존 음악/라디오/NAS UI/네이티브 열기 7. 합성 PCM16 48kHz mono 20초 440Hz 음악의 실제 주파수/레벨, EQ 아래 배치, 모드/색상/확대, AudioContext 1개 유지, 일시정지/끄기/화면 밖 렌더링 중지와 화면 이동 시 Context 종료, 원본 SHA-256 유지 확인. 실제 NAS 장치·실제 OTT 계정·전용 엔진의 시각화는 미검증/미구현이다.

초기 검증에서 분석 FFT 구간을 늘리거나 새 음원의 준비를 기다리지 않으면 기존 DSP 비교 기준이 달라지는 문제가 드러났다. 최종 구성은 원래 분석기와 오디오 연결을 유지한다. DSP 검사는 currentSrc/readyState/재생 시간이 새 입력의 유효한 구간임을 확인한 후 측정하며, 리미터 입력과 EQ 메뉴 상태를 각 검사에서 명시한다. 임계값을 낮춰 실패를 숨기지 않았다. 일시정지 검사에서는 뷰포트/크기 관찰자의 일회성 재도장을 연속 애니메이션 누수로 오인하지 않도록 구분했다.

타입 검사·변경 경로 ESLint·Electron 빌드 통과. 캡처 scratchpad/music-visualizer-spectrum.png 및 music-visualizer-aurora.png를 직접 확인했다. 로그 scratchpad/music-visualizer-build.log, music-visualizer-typecheck.log, music-visualizer-lint.log, music-visualizer-final-e2e.log. 기존 1.38.0 배포 파일은 갱신하지 않았다. 이번 변경의 패키지 실행/실제 설치를 검증한 결과는 아니다.

## 2026-12-01 음악 시각화 1.39.0 배포 빌드

1.39.0 배포 검증 (2026-12-01): 타입 검사·Electron 빌드·NSIS/포터블 패키징 종료 코드 0. HongsPlayer 0.2.11은 이번에 변경/재빌드하지 않고 검증된 동일 모듈을 포함했다. Infrastructure DLL은 앞선 게시본과 SHA-256 일치. 양쪽 아카이브의 전체 HongsPlayer/FFmpeg/라이선스/app.asar 검사 통과, Main/Preload/UI 42개 파일이 현재 빌드와 바이트 일치했다.

실제 win-unpacked 배포본에서 시각화 화면 검사 3개 통과(11.8초): 실제 신호·EQ 아래 배치, 모드/색상/크기·AudioContext/재생 유지, 일시정지/끄기/화면 밖 렌더링 중지·화면 이동 시 Context 해제. app.isPackaged=true 및 개발 FFmpeg PATH/FFMPEG_PATH/FFPROBE_PATH 없이 tools:recheck ready=true 확인. 합성 PCM16 48kHz mono 음악으로 시험했고 물리 출력만 시험 창에서 음소거했다. 앞선 소스 단위 2개·GUI 14개를 이번 패키지 검사 개수로 재사용하지 않는다. 실제 설치 마법사·포터블 자기 압축 해제 런처 실행·실제 NAS/OTT 계정·주관적 청취·외부 게시는 미검증/미실행이다.

배포 폴더: release/music-visualizer-1.39.0/

- 설치형 VideoSlim Desktop-Setup-1.39.0-x64.exe: 247227318바이트, SHA-256 F70BADECFF90822CDF5FD74883BD59E4CAB5BA75BADEEBBAE4BF50520ED05825
- 포터블 VideoSlim Desktop-Portable-1.39.0-x64.exe: 246964397바이트, SHA-256 2DBA97BF5240074B511E26BD269C343CCAC6D6C5D12FAE2582BEBC5F9F81932C

.sha256 파일 포함. 로그 scratchpad/visualizer-release-typecheck.log, visualizer-release-build.log, visualizer-release-package.log, visualizer-release-payload.log, visualizer-release-archive.log, visualizer-release-packaged-e2e.log.



## 2026-12-03 오디오 편집 1단계

로컬/NAS 입력 → 실제 파형 → 단일 구간 자르기/미리 듣기 → 새 WAV 저장 흐름을 구현했다. 신규 확인 결함은 시작 복구의 임시 폴더 정리와 미리 듣기의 충돌(P1), 작성 중 비동기 파일 확정 await 누락(P1)이며 수정·회귀 검증했다. 기존 사용자 결함으로 확대 해석하지 않는다. 이번 선택 7개 테스트 파일 43건과 실제 Electron 개발 빌드 화면 1건이 통과했다. 타입·변경 경로 ESLint·개발 빌드도 통과했다. 실제 NAS/오디오 장치·최대 길이 RSS·설치/배포는 미검증/미실행이다. 구조, 입력 구성, 검사 범위와 다음 우선순위는 [AUDIO_EDITOR_MVP.md](AUDIO_EDITOR_MVP.md)에 기록했다.


## 2026-12-03 영상 편집 고도화 1차

정밀 타임코드·슬립/롤링·선택 구간 렌더·결과 일관성·긴 타임라인 눈금을 구현했다. 기존 0.1초 편집 프레임 캐시, 늦은 프레임 응답 적용, 프로젝트 수정 후 과거 렌더 표시와 저장/렌더 경합을 보강했다. 리비전은 객체 키 순서를 정규화해 계산한다. 관련 10개 파일 80건 통과 후 마지막 눈금 변경의 관련 단위 30건 재검증, 최종 Electron 화면 3건·타입·변경 경로 ESLint·개발 빌드 통과. 기존 합치기 테스트의 잘못된 #fff 입력은 유효한 #ffffff로 수정했다. GPU 실장치·NAS·VFR 프레임 인덱스·전체 대형 프로젝트 성능·설치형/포터블은 새로 검증하지 않았다. 구현/제약/다음 우선순위는 [PRO_EDITOR_PHASE1.md](PRO_EDITOR_PHASE1.md)에 기록했다.

## 1.40.0 Windows 빌드 및 패키지 검증 (2026-12-03)

오디오 편집 MVP와 영상 정밀 편집 고도화를 포함한다. HongsPlayer 0.2.11 소스 빌드/자체 포함 게시, Electron 1.40.0 빌드, NSIS 설치형·포터블 생성이 종료 코드 0으로 완료됐다. 최초 Electron 런타임 다운로드는 네트워크 EACCES로 실패했고, 설치된 동일 버전 Electron 44.9.1 배포본을 지정해 새 폴더에서 성공했다. native 복원/게시에는 NuGet 취약성 데이터 조회 연결 실패 NU1900 경고가 있었으며 취약성 조회 성공으로 표현하지 않는다.

배포 폴더: release/editor-1.40.0-offline/

- VideoSlim Desktop-Portable-1.40.0-x64.exe: 246973275바이트, SHA-256 D205597F245085ABE88B276E5006AF0B79E6410E91E7052636B2DC4C4A7BA020
- VideoSlim Desktop-Setup-1.40.0-x64.exe: 247236120바이트, SHA-256 9DE6FCA3319CE2B49EC7EF45556FEE6854541A8827D6A214A6BE2DC20AA48EC9

각 .sha256 사이드카와 verify-release.ps1 해시 검증 통과. 코드 서명은 NotSigned다. 설치형·포터블 압축 해제 후 FFmpeg 고정 해시, HongsPlayer 전체 파일, 라이선스, app.asar와 중복 바이너리 제외 검사가 통과했다. Main/Preload/Renderer 45개 파일은 이번 빌드와 바이트 일치한다.

실제 win-unpacked 패키지 실행에서 화면 검사 2건 통과(26.5초): 오디오 파일 열기·파형·미리 듣기·WAV 저장·모의 NAS 선택, 영상 정밀 트림·실행 취소·구간 렌더·변경 감지·재열기·원본 해시. app.isPackaged=true, 개발 FFmpeg 디렉터리 없는 PATH 및 FFMPEG_PATH/FFPROBE_PATH 제거 환경을 사용했다. 이번 타입 검사와 변경한 패키지 검사 파일의 ESLint도 통과했다. 설치 마법사·포터블 압축 해제 런처 자체 실행·실제 NAS·주관적 청취·외부 게시는 수행하지 않았다.

로그: scratchpad/editor-1.40.0-{player,build,package-offline,typecheck,payload,archives,packaged-tests}.log.


## 2026-12-03 Clipchamp 첨부 화면 참고 — 메뉴 중심 편집 UI

사용자가 제공한 두 화면의 넓은 미리보기·하단 타임라인·선택 클립 메뉴 구조를 참고했다. Clipchamp 전체 기능을 복제하거나 현재 제품의 모든 메뉴를 조사한 작업은 아니다.

### 구현

- 속성은 오른쪽 레일의 클립·효과/프로젝트/출력 패널로 열고 닫는다. 작은 화면에서는 덮개형 패널을 사용한다. 정밀 편집·필름스트립은 접어두며, 덜 쓰는 프로젝트 명령은 더 보기에 배치했다.
- 미리보기는 원본 비율을 유지해 영역에 맞추며, 타임라인에는 흰색 재생 헤드와 선택 클립 트림 손잡이를 표시한다. 실제 드래그 트림을 유지한다. 캔버스 변형/크롭 손잡이를 새로 구현했다고 표시하지 않는다.
- 클립 우클릭, Shift+F10, 미리보기의 선택 클립 메뉴로 복제·복사·붙여넣기·삭제·분할·프레임 고정·기간 편집·이름 바꾸기·기타 옵션을 연다. 기간/이름은 별도 대화상자에서 변경하고 각각 실행 취소·자동 저장으로 연결한다.
- 메뉴는 화면 안으로 위치를 보정하고 방향키·Home/End·Esc와 포커스 복원을 지원한다. 바깥 입력칸을 클릭하면 입력칸의 포커스를 유지한다. 편집 대화상자에서는 플레이어 단축키를 차단한다. 메뉴 진입 시 근사 재생을 멈춘다.
- 우클릭한 대상 ID를 명령에 전달한다. 붙여넣기는 그 클립 뒤에 삽입하며, 분할·프레임 고정은 대상과 재생 헤드 조건에 맞을 때 활성화한다.

### 근거와 검증

기존 개발 빌드에서 재생 헤드가 다른 클립에 있는데도 분할 메뉴가 활성화되는 것을 새 화면 검사로 재현했다(수정 전 실패). 선택 상태 갱신 전에 만들어진 메뉴의 붙여넣기/프레임 고정이 이전 선택을 참조할 수 있는 코드도 확인해 명시적 대상 ID로 바꿨다. 이 두 명령의 과거 실사용 오류를 별도로 재현했다고 보고하지 않는다.

이번 관련 단위 5개 파일 **54건 통과**, Electron 개발 화면 4개 파일 **12건 통과**(42.1초). 마지막 메뉴 외부 클릭 포커스 보완 후 해당 화면 **1건 재검증 통과**(13.9초). 중복 실행을 서로 다른 테스트로 합산하지 않는다. 분할·프레임 고정·대상별 붙여넣기·이름/기간·Undo/Redo·실제 드래그 트림·키보드·화면 경계·기존 전환/텍스트/내보내기/재생/자동 저장을 검사했다. 마지막 타입 검사·변경 경로 ESLint·개발 빌드도 통과했다. 합성 160×90 30fps H.264 yuv420p 영상과 기존 합성 픽스처, 격리한 임시 프로필을 사용했다.

다크·라이트 화면을 확인했다: scratchpad/editor-context-dark.png, scratchpad/editor-context-light.png. 확대된 저해상도 합성 영상은 실제 고해상도 미디어의 화질 검증을 뜻하지 않는다. 실제 NAS·장치·고해상도 DPI는 이번에 검증하지 않았다. 설치형/포터블은 이번 UI로 다시 생성하지 않았으며 기존 1.40.0 배포 파일과 개발 소스를 구분한다.

주요 파일: src/renderer/pages/VideoEditorPage.tsx, ContextMenu.tsx, ClipEditDialog.tsx, VideoEditorWorkspace.css. UI 프레임워크·Main/IPC·프로젝트 형식·원본 파일 정책은 교체하지 않았다.


## 2026-12-06 이미지 캡처·주석 통합

기존 이미지 편집기에 캡처 선택 오버레이, 원본 좌표 주석, 최근 캡처 보관함, 일괄 저장/인쇄, 로컬 Windows OCR/얼굴 모자이크를 추가했다. 상세 사용 위치, 책임 분리, 매뉴얼 대비 미구현 항목은 IMAGE_CAPTURE_EDITOR.md를 따른다.

소스 검사 지연 중 취소/잠금 후 이전 요청이 계속되는 결함을 수정 전 실패하는 단위 2건으로 재현해 요청 진입 시점 인증/취소 세대를 고정했다. 실제 외부 유출을 확인한 것은 아니다. 캡처 취소 알림, Esc/포커스, 저장 중 편집 변경의 미저장 상태와 앱 보관함 경계도 보완했다.

이번 관련 단위 6개 파일 28건, 실제 FFmpeg 통합 9건이 통과했다. Electron 화면 4개 경로를 검사했다. 최종 묶음의 로컬 분석 검사는 도구 탐지 완료 전에 시작해 TOOL_NOT_FOUND가 발생했으며 준비 상태 대기를 추가해 해당 검사를 재실행했다. 반복 실행을 추가 테스트 수로 합산하지 않는다. 정적 합성 창은 실제 Windows 스크롤 후 앞/뒤 픽셀 일치를 확인했으며 스무스 스크롤 비활성 조건을 사용했다. 일반 외부 앱·애니메이션 지원으로 확대 해석하지 않는다.

타입 검사·변경 경로 ESLint·개발 빌드 성공. 합성 이미지와 임시 프로필을 사용했고 실제 클립보드와 프린터는 스텁으로 대체했다. Windows OCR 문장 인식과 얼굴 없는 입력의 빈 결과는 실제 API로 확인했다. 실제 인물 사진 정확도·혼합 DPI·실제 프린터·시작 실행/트레이의 설치 패키지 적용은 미검증이다. AI 복원·배경 제거·인페인팅은 미구현이다. 설치형/포터블은 재생성하지 않았다.
