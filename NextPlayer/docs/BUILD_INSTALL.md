# 설치 · 빌드 가이드

## 사용자 실행

독립 게시 명령의 출력 `artifacts/HongsPlayer-0.2.9-win-x64` 폴더 전체를 복사하고 `HongsPlayer.exe`를 실행한다. VideoSlim 통합 빌드는 out/nextplayer와 resources/nextplayer를 사용한다. 자체 포함 게시본은 .NET 10·LibVLC·FFmpeg/FFprobe를 제공한다. Python, 별도 VLC 설치, 관리자 권한은 필요하지 않다. Windows x64 대상이며 독립 HongsPlayer의 설치 마법사·코드 서명은 Phase 6 범위다.

게시본을 다른 폴더로 옮길 때 libvlc/win-x64와 runtimes를 포함한다. 한 EXE만 분리하면 재생 엔진을 찾을 수 없다. 사용자 데이터는 `%LOCALAPPDATA%/NextPlayer`에 둔다. `--data-dir <path>`로 별도 데이터 위치를 지정할 수 있으며 뒤에 파일 경로를 여러 개 전달하면 목록에 추가하고 재생한다.

## 개발

.NET 10.0.404 SDK 또는 global.json의 rollForward 정책을 만족하는 SDK를 사용한다. .NET 10을 지원하는 Visual Studio에서 `NextPlayer.sln`을 열거나 CLI로 빌드한다. 시스템 SDK를 바꾸지 않으려면 `scripts/bootstrap-sdk.ps1`로 상위 저장소 scratchpad/dotnet10에 로컬 SDK를 준비한다. 공식 SDK의 고정 SHA-512를 확인한다.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File NextPlayer/scripts/bootstrap-sdk.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File NextPlayer/scripts/build.ps1 -Publish
powershell -NoProfile -ExecutionPolicy Bypass -File NextPlayer/scripts/test.ps1
```

빌드는 NuGet lock 파일을 사용한다. 테스트는 기존 저장소의 `resources/binaries/win32-x64/ffmpeg.exe` 또는 PATH의 FFmpeg로 합성 영상을 만든다. 없으면 저장소의 `scripts/fetch-ffmpeg-win.mjs`를 Node로 실행한다. 게시 시 기존 실행 파일을 tools/ffmpeg에 복사한다. Phase 2 분석은 FFmpeg/FFprobe 외부 프로세스를 사용하며 기본 재생은 LibVLC다. GPL 구성 고지는 FFMPEG_NOTICES.md를 따른다.

Windows UI Automation과 기본 오디오 장치 출력 테스트는 대화형 데스크톱·오디오 endpoint가 필요하다. CI는 UI를 제외하고 `NEXTPLAYER_SKIP_AUDIO_DEVICE_TEST=1`로 장치 의존 테스트 한 개를 명시적으로 건너뛴다. PCM 디코딩 테스트는 계속 실행한다. 실제 로컬 검증에서는 해당 환경 변수를 설정하지 않는다.

로그는 데이터 폴더의 logs에 있다. 손상 설정을 저장할 때 `.invalid-<id>.json` 백업을 남긴다. API 키/토큰 저장 기능은 아직 없고 민감 값을 일반 JSON에 추가하지 않는다. 후속 인증 기능은 DPAPI 보호 저장소를 구현한 후 연결해야 한다.
