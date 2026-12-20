# 프로젝트 구조

| 프로젝트                          | 실제 역할                                                                     |
| --------------------------------- | ----------------------------------------------------------------------------- |
| src/NextPlayer.Domain             | MediaEntry, PlayerSettings, PlaybackSnapshot와 상태·반복 열거형               |
| src/NextPlayer.Contracts          | IPlaybackEngine, ISettingsStore, IPlayerRepository, IFilePicker, AI 확장 계약 |
| src/NextPlayer.Application        | 재생목록 입력·중복 제거·반복 경계, 긴 시간 표시                               |
| src/NextPlayer.Infrastructure     | LibVLC 구현, EF Core SQLite, migrations, JSON 설정, Serilog 어댑터            |
| src/NextPlayer.Desktop            | App DI 조립, Views, ViewModels, Themes, Windows 파일 선택/Dispatcher          |
| src/NextPlayer.AI                 | 후속 공급자 구현용 독립 모듈. 현재 가짜 AI 구현 없음                          |
| tests/NextPlayer.UnitTests        | 정책·설정 검증·취소·시간·ViewModel 명령                                       |
| tests/NextPlayer.IntegrationTests | 실제 LibVLC 디코딩/오디오·SQLite·JSON                                         |
| tests/NextPlayer.UITests          | Windows UI Automation으로 실제 WPF 프로세스 조작                              |

`scripts/`는 로컬 SDK 준비·빌드·테스트·라이선스 목록 생성을 담당한다. `artifacts/`, `bin/`, `obj/`, `TestResults/`는 Git에서 제외한다. 실제 CI 파일은 이 저장소 루트의 `.github/workflows/nextplayer-windows.yml`이다. NextPlayer를 별도 저장소로 옮길 때 해당 workflow를 함께 옮긴다.

Controls/Converters/Assets, AI SpeechRecognition/Translation/VideoAnalysis 등은 기능이 생길 때 파일을 추가한다. Phase 1에서 사용하지 않는 화면·가짜 구현을 형식적으로 생성하지 않는다.

0.2.1의 PreferencesViewModel/PreferencesWindow는 설정 초안과 저장·적용·취소를 담당한다. 기존 MainViewModel의 재생·실제 설정 상태와 분리하며 FrameAnalysisViewModel은 분석 프레임 상태를 유지한다.
