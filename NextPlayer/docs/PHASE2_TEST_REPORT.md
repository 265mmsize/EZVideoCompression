# Phase 2 검증

2026-11-15, Windows 10.0.19045 x64, .NET SDK 10.0.404/runtime 10.0.15, LibVLCSharp 3.10.2/LibVLC 3.0.24, FFmpeg 6.0.

로컬 테스트: 단위 30개, 통합 15개, 실제 WPF UI 2개 통과, 실패·건너뜀 0. 고유 테스트 합계 47개. 단위 최종 TRX는 TestResults/Phase2FinalUnit, 서비스 통합은 Phase2FinalIntegration, UI는 UI 및 Phase2PublishedUI에 남긴다. 반복 실행한 같은 UI 시나리오를 별개 개수로 더하지 않는다. 원본 합성 입력의 전후 SHA-256 일치.

- 단위: 배속·시간·긴 시간·A-B 경계, 프리셋, 5종 자막의 0초·겹침·언어·잘못된 시간, 기존 재생목록·MainViewModel 회귀. 소스 오류 뒤 재연결 시 기존 위치를 0으로 덮어쓰지 않는 경로, 지연된 슬라이더 Seek가 고급 시간 이동을 덮어쓰지 않는 경로도 검증.
- 저장소: Phase 1 migration만 적용한 DB에 목록·긴 위치를 저장하고 Phase 2로 업그레이드. 북마크 CRUD와 GUID 재연결, 대상 없음 거부, 인코딩 UTF-8/UTF-16LE/BE/CP949, 원본 보호·정규화·프리셋 JSON.
- 실제 FFmpeg: 6프레임 RGB 반복 패턴을 H.264/yuv444p/B-frame으로 생성, CFR 및 VFR+5초 시작 오프셋. 비순차·역순 PNG를 1픽셀 RGB로 독립 확인, 프레임 번호·PTS 시간 이동·키프레임·캐시 확인. 캐시는 원본 변경 시 거부. 실제 장기 실행 도구 취소와 인덱싱 도중 취소 후 파일 정리.
- 실제 LibVLC: 음성 전용 경로에서 2배속 재생 시계, Pause, A-B 되돌아감·해제·EOF 포함 반복·정지, 다중 음성 트랙 전환. 기존 MP4/MKV/VFR/WAV PCM, 기본 장치 출력 버퍼·음량·음소거, 손상 입력 복구도 재실행.
- 실제 WPF: 기존 재생·영상/소리 카운터·Seek·전체 화면·목록/설정/위치 복원·EOF 회귀. 고급 화면의 배속·프리셋·A-B·북마크 CRUD/재실행 복원·SRT 연결/싱크·미디어 정보·프레임 5→4→5 표시·분석 후 일시정지·임시 파일 정리.

UI Automation 개발 중 owned window를 Root의 직계 자식으로만 검색해 누락했다. MainWindow의 descendant에서 검색하도록 수정했다. 처리 중 UI 트리가 바뀌는 구간은 존재/활성화 상태를 기다린다. 강제 종료 진단 정리도 프로세스 종료를 기다리며 정리 오류가 실제 검증 실패를 덮지 않게 기록한다. 이는 제품 재생 엔진의 결함과 구분한다.

Phase 1의 VFR+dummy video/PCM 네이티브 종료 원인은 수정 완료로 선언하지 않는다. TEST_REPORT.md의 기록을 유지한다. 영상은 실제 WPF VideoView, 헤드리스 서비스는 audioOnly, 정밀 분석은 FFmpeg를 사용한다.

장치별 GPU·HDR·4K/8K·장시간 메모리·DPI·블루투스·피치/음질·모든 ASS 효과/폰트 조합·SMI 시각 품질·모든 코덱 변형·키보드 레이아웃별 단축키는 미검증이다. PNG 비교는 SDR 합성 입력이며 원본 크기 캡처 검증이 아니다. 설치 마법사·서명·실제 OS 설치는 수행하지 않았다.

자체 포함 win-x64 게시본 0.2.0에는 .NET·VLC 플러그인·FFmpeg/FFprobe·고지 문서를 포함한다. UI 테스트는 자식 앱의 DOTNET_ROOT/DOTNET_ROOT_X64를 제거하여 실행했다. 최종 게시본의 기본 재생 회귀와 고급 화면 두 시나리오가 통과했다 (Phase2PublishedUI/2026-11-15_15_10_32 TRX). 재실행 시 분석 도중 앱을 닫아 취소·자원 정리도 확인했다. 최종 단위 30개 결과는 Phase2FinalUnit/2026-11-15_15_09_44, 통합 15개는 Phase2FinalIntegration/2026-11-15_15_04_09 TRX다.

잠금 복원·Release 솔루션 빌드는 경고/오류 0. 게시 후 일반 잠금 복원이 실패한 NU1004는 Directory.Build.props에 RuntimeIdentifiers=win-x64를 고정하고 lock 파일을 갱신해 해결했다. 반복 게시와 게시 직후 `restore --locked-mode` 성공을 확인했다. 원격 CI는 수정했지만 실행하지 않았다.
