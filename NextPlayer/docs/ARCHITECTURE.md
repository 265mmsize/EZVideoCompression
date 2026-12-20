# 시스템 아키텍처

## 의존성

```text
Desktop (WPF / MVVM / composition root)
  -> Infrastructure (LibVLCSharp / SQLite / JSON / Serilog)
  -> Application (playlist import, timing rules)
  -> AI (extension module; implementation deferred)
Infrastructure / Application / AI -> Contracts -> Domain
```

Domain은 외부 라이브러리를 참조하지 않는다. Contracts는 재생·파일 선택·저장·로그·UI 디스패치 인터페이스와 AI 확장 계약을 제공한다. 순환 프로젝트 참조는 없다. AI 공급자는 아직 등록하지 않으며 Python도 실행하지 않는다.

`App.xaml.cs`가 Microsoft.Extensions.DependencyInjection으로 서비스를 조립한다. `MainViewModel`은 CommunityToolkit.Mvvm의 ObservableObject·RelayCommand·AsyncRelayCommand를 사용한다. 인터페이스로만 재생·저장을 호출한다. `MainWindow`는 VideoView 연결, 창 상태·드롭·키 입력을 담당하며 디코딩 로직을 갖지 않는다.

## 실제 재생

`VlcPlaybackEngine`은 LibVLCSharp 3.10.2 + VideoLAN.LibVLC.Windows 3.0.24를 사용한다. LibVLC는 demux, 디코딩, 재생 시계, 영상·오디오 동기화와 출력 장치를 관리한다. 앱이 자체 WASAPI 배타적 엔진을 구현했다고 주장하지 않는다. 기본 장치 출력과 자동 하드웨어 디코딩 선택은 LibVLC 기능을 사용하며, 장치별 4K/8K/HDR 지원은 별도로 검증해야 한다.

네이티브 생성과 변경 작업은 worker에서 SemaphoreSlim으로 직렬화한다. 이벤트는 상태만 기록하며 콜백 안에서 Stop/Play를 재진입 호출하지 않는다. Phase 2는 40ms 모니터로 A-B 경계를 확인하고 DTO를 전달한다. 파일 교체 후 이전 경로의 지연 스냅샷은 무시한다.

로컬 파일 접근과 트랙 파싱을 확인한 뒤 재생한다. 파싱은 10초 상한과 CancellationToken을 갖는다. 영상/오디오 트랙이 없는 손상 파일은 정상 EOF와 구분한다. 음성 장치 명령은 비동기로 반영될 수 있으며 테스트도 완료 상태를 기다린다.

Seek는 시간 기반이며 프레임 정확성을 주장하지 않는다. 사용자의 연속 Seek는 지연·취소로 마지막 요청만 적용한다. 파일별 위치는 5초 간격 및 종료/교체 시 저장한다. EOF는 한 번 처리하고 자동 다음/반복 정책을 적용한다.

## 수명과 데이터

창 종료는 고급 창의 작업 취소·대기 후 위치·설정을 저장하고 VideoView·재생 엔진·DI 서비스를 해제한다. Phase 2의 ToolProcess는 셸 없이 ArgumentList로 FFmpeg를 실행하며 stderr와 stdout을 함께 읽고 크기/시간 제한을 적용한다. 종료 시 자신이 시작한 프로세스만 종료·대기한다. FrameAnalysisViewModel은 정밀 프레임 상태를 보유하며 WPF PNG 표시와 분리한다. 고급 창은 소스별 취소 범위와 작업 목록을 소유하고 읽은 구간·트랙·메타데이터를 표시한다. 자세한 분석·캐시 정책은 PHASE2.md를 따른다.

설정은 LocalAppData/NextPlayer/settings.json에 임시 파일 → 교체 방식으로 저장한다. 손상 설정을 새 값으로 저장할 때 별도 백업을 보존한다. 데이터베이스는 EF Core migration으로 생성한다. 원본 미디어에는 쓰기 작업을 하지 않는다.

Serilog 파일 로그는 일자·크기로 회전한다. 사용자에게 오류를 표시하고 상세 예외는 로그에 남긴다. 취소는 정상 경로로 기록한다. 로그는 자동 업로드하지 않는다.
