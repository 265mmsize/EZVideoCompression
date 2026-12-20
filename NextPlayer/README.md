# HongsPlayer — Phase 2

C# / .NET 10 / WPF / LibVLCSharp 기반의 독립형 Windows x64 미디어 플레이어입니다. **영상과 소리를 함께 재생**하며 기존 VideoSlim/Pot-X 코드는 교체하지 않습니다. PotPlayer의 코드·아이콘·로고·스킨을 사용하지 않았습니다.

구현: 파일·폴더 열기, 파일 드롭, 재생/일시정지/정지, 시간 Seek, 볼륨/음소거, 전체 화면, 이전/다음, 자동 다음 파일, 한 곡/전체 반복, 검색 가능한 재생목록·순서 변경·제거, 파일별 위치 기억, JSON 설정, SQLite 저장, 다크/라이트 모드.

Phase 2: 0.1–4.0 배속·저장 프리셋, A-B 반복, SQLite 북마크·파일 재연결, 자막·오디오 트랙 선택과 외부 SRT/SMI/ASS/SSA/VTT·싱크·구간 반복, FFprobe 정보·챕터, 별도 FFmpeg 정밀 프레임 분석. **고급 제어** 또는 G 키로 연다.

0.2.1: F5 환경설정, 상단/우클릭 메뉴, F6 재생목록 접기, 항상 위에·탐색 간격 저장, X/C/Z·D/F·Enter 등의 키를 추가했다. [구현 범위·가이드 검토](docs/PREFERENCES_REVIEW.md).

0.2.2: MKV/네트워크 파일의 사전 분석 미완료를 재생 불가로 단정하지 않고 실제 재생으로 이어가며, 트랙 갱신·시작 시간 감시·진단 로그를 보완했다. VideoSlim 1.22.1에 이 소스를 통합한다.

0.2.4: VideoSlim이 내려받아 검증한 SRT 자막을 현재 재생에 연결하는 전용 제어 명령을 추가했다. 영상 경로를 네이티브 재생 게이트에서 다시 확인하므로 다운로드 중 다른 영상으로 이동하면 이전 자막을 그 영상에 적용하지 않는다. 자막 연결은 재생을 다시 열거나 위치·일시정지 상태를 변경하지 않는다. 검색·다운로드·계정 관리는 VideoSlim에서 담당한다.

0.2.5: VideoSlim이 보내는 원문·번역 텍스트를 VideoView 위의 별도 WPF 계층에 동시에 표시한다. 두 자막의 위치(0~100%)와 글자 크기를 조절하며, 전체 화면·창 크기 변경에도 화면 안으로 배치한다. 이중 표시 동안만 VLC 자막 트랙을 숨기고 해제하면 이전 선택을 복원한다. 영상 변경·정지 시 텍스트를 지우며 번역 네트워크 요청은 이 플레이어에서 하지 않는다. 백분율은 레터박스를 포함한 VideoView의 사용 가능한 이동 범위이며 안전 여백은 8 DIP다. ASS 효과 대신 일반 텍스트로 표시한다.

0.2.9: 표시명과 실행 파일을 HongsPlayer로 변경했습니다. 기존 설정 호환을 위해 내부 프로젝트·네임스페이스와 기본 데이터 폴더 이름은 유지합니다.

## 실행

독립 게시 명령 실행 후 `artifacts/HongsPlayer-0.2.9-win-x64/HongsPlayer.exe`를 실행하세요. 폴더 전체가 필요하며 EXE만 복사하면 안 됩니다. 자체 포함 배포본은 .NET/Python/VLC/FFmpeg 별도 설치가 필요하지 않습니다. URL·AI 작업은 아직 구현하지 않았습니다.

```powershell
# 저장소 루트에서 실행
powershell -NoProfile -ExecutionPolicy Bypass -File NextPlayer/scripts/bootstrap-sdk.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File NextPlayer/scripts/build.ps1 -Publish
powershell -NoProfile -ExecutionPolicy Bypass -File NextPlayer/scripts/test.ps1
```

Visual Studio 솔루션: `NextPlayer.sln`. NuGet 버전은 `Directory.Packages.props`, 해시는 `packages.lock.json`에 고정합니다. 재생은 LibVLC, 분석과 미디어 정보는 동봉 FFmpeg/FFprobe를 사용합니다.

자막 편집·캡처·녹화·AI·번역·산업용 분석·네트워크 스트리밍은 후속 단계입니다.

## 문서

- [프로젝트 구조](docs/PROJECT_STRUCTURE.md), [시스템 아키텍처](docs/ARCHITECTURE.md)
- [기능 명세와 구현 현황](docs/FEATURES.md), [DB 스키마](docs/DATABASE.md)
- [설치·빌드 가이드](docs/BUILD_INSTALL.md), [사용자 매뉴얼·단축키](docs/USER_MANUAL.md)
- [Phase 2 테스트 결과](docs/PHASE2_TEST_REPORT.md), [Phase 1 검증·실패 기록](docs/TEST_REPORT.md), [외부 구성요소](docs/THIRD_PARTY_NOTICES.md)
- [0.2.1 환경설정 구현·검토·검증](docs/PREFERENCES_REVIEW.md)
- [Phase 2 작업과 기술적 한계](docs/PHASE2.md)
