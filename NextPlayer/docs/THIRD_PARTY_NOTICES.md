# 외부 라이브러리 · 버전 검토

선택일: 2026-11-15. NuGet v3 버전 목록과 실제 복원된 nuspec의 라이선스 메타데이터를 확인했다. .NET 10 계열 패키지는 11.x 대신 10.0.15를 선택했다. 실제 컴파일 및 런타임 검증 결과는 테스트 보고서에 기록한다.

Phase 2의 FFmpeg 6.0 GPL v3 빌드 추가는 [FFMPEG_NOTICES.md](FFMPEG_NOTICES.md)를 따른다. 이 실행 파일을 LGPL 전용으로 표시하지 않는다.

| 구성요소                                      | 버전     | 패키지 선언 라이선스                                 |
| --------------------------------------------- | -------- | ---------------------------------------------------- |
| .NET SDK                                      | 10.0.404 | Microsoft 배포의 LICENSE/THIRD-PARTY-NOTICES 참고    |
| LibVLCSharp / WPF                             | 3.10.2   | LGPL-2.1-or-later                                    |
| VideoLAN.LibVLC.Windows                       | 3.0.24   | LGPL-2.1-or-later (플러그인별 조건은 개별 확인 대상) |
| CommunityToolkit.Mvvm                         | 8.4.2    | MIT                                                  |
| Microsoft.Extensions.DependencyInjection      | 10.0.15  | MIT                                                  |
| Microsoft.EntityFrameworkCore.Sqlite / Design | 10.0.15  | MIT                                                  |
| Serilog                                       | 4.4.0    | Apache-2.0                                           |
| Serilog.Sinks.File                            | 7.0.0    | Apache-2.0                                           |
| xUnit                                         | 2.9.3    | Apache-2.0                                           |
| xunit.runner.visualstudio                     | 4.0.1    | 실제 nuspec/라이선스 참고 (테스트 전용)              |
| Microsoft.NET.Test.Sdk                        | 18.12.0  | MIT (테스트 전용)                                    |

실제 전이 의존성·버전·해시·라이선스 메타데이터는 `DEPENDENCIES.json`과 각 프로젝트 packages.lock.json을 따른다. `scripts/licenses.ps1`은 런타임 패키지의 nuspec과 패키지에 포함된 LICENSE/NOTICE를 게시 폴더에 복사한다. 이 목록은 패키지 메타데이터의 기록이며 모든 VLC 플러그인의 재배포 조건 검토가 끝났다는 인증이 아니다. 외부 공개 배포는 별도 검토 대상이다. 현재 결과물은 로컬 개발·검증용이며 자체 프로젝트의 배포 라이선스도 아직 정하지 않았다.

공식 출처: [LibVLCSharp](https://github.com/videolan/libvlcsharp), [WPF VideoView/airspace 안내](https://github.com/videolan/libvlcsharp/blob/3.x/src/LibVLCSharp.WPF/README.md), [NuGet LibVLCSharp.WPF](https://www.nuget.org/packages/LibVLCSharp.WPF/3.10.2), [NuGet VideoLAN runtime](https://www.nuget.org/packages/VideoLAN.LibVLC.Windows/3.0.24), [MVVM commands](https://learn.microsoft.com/dotnet/communitytoolkit/mvvm/asyncrelaycommand).
