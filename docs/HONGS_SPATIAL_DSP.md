# Hongs Spatial 네이티브·라디오 확장과 대기열 수정 (1.37.0 / HongsPlayer 0.2.11)

설정의 Hongs Spatial은 앱 내부 음악·영상뿐 아니라 전용 엔진으로 열기/HongsPlayer 창과 직접 라디오에 연결된다. 네이티브는 디코딩 PCM → 자체 C# DSP → WinMM 기본 장치 공유 출력(48kHz/S16/스테레오) 경로다. 음성 대역 보정, 압축·보상 방식 평준화, 샘플 피크 리미터, 약 0.35ms 교차 지연/크로스피드를 제공한다. Web Audio의 HRTF/잔향과 네이티브 크로스피드는 다른 구현이며 동일한 청취 결과를 보장하지 않는다. Dolby 인증·Atmos·객체/높이 채널 복원·True Peak/LUFS 인증·비트퍼펙트/비트스트림·WASAPI 배타적·ASIO 기능이 아니다.

사용 위치: VideoSlim 설정 → Hongs Spatial. 전용 엔진을 열기 전에 최신 값을 전달하고 재생 중 변경은 IPC로 적용한다. 네이티브 F5 → 오디오에서도 효과와 강도를 저장할 수 있다. VideoSlim의 세션 설정과 단독 HongsPlayer의 저장 설정은 별개이며, 호스트에서 다음 영상을 열 때 공통 설정을 다시 적용한다. 초기화 시 공유 출력 장치를 열지 못하면 LibVLC 기본 출력으로 돌아가고 DSP를 켤 때 명확한 오류를 낸다. 실행 도중 출력 오류는 재생 오류로 표시한다.

라디오: 뮤직 → 온라인 라디오 → Groove Salad/Drone Zone/Secret Agent의 ‘앱에서 듣기’. 사용자가 누르기 전에는 접속하지 않는다. CSP와 Main 네트워크 정책에서 정확한 3개 스트림 URL의 media 요청만 추가 허용하고 잠금·가짜 화면에서는 차단한다. 전체 HTTPS를 허용하지 않는다. 웹 방송/OTT/YouTube Music/PC 전체 소리에는 이 DSP가 연결되지 않는다. DRM·사이트 격리를 해제하거나 외부 페이지에 앱 IPC를 주입하지 않았다.

## 확인된 대기열 결함과 수정

사용자가 ‘오디오 출력 대기열이 가득 찼습니다’를 보고했다. 초기 코드에 디코더가 두 초 버퍼보다 앞서면 예외를 내는 경로가 있었다. 유효한 PCM 선행 디코딩을 출력 장애로 처리한 설계 결함이다. 큐 용량은 유지하고 생산자가 출력 소비를 기다리게 바꿨다. 네이티브 콜백의 가변 크기는 20ms 조각으로 복사해 2초보다 큰 정상 콜백도 거부하지 않는다. 메모리는 큐 상한과 현재 조각으로 제한한다.

Stop/Pause/Seek/파일 전환/종료 전에 대기 생산자를 중단하고, Flush 세대가 바뀌면 이전 패킷의 남은 조각을 거부한다. VLC 콜백에서 VLC의 Stop/Play/Dispose에 재진입하지 않는다. 출력 전용 worker가 WinMM 버퍼를 소유하며 WHDR_DONE/Unprepare 이후에만 고정 메모리를 해제한다. 장치 오류를 단순 큐 대기와 구분한다.

## 이번 작업에서 실제 실행한 검사

- Node 단위 9개, 타입 검사와 변경 경로 ESLint, Electron 빌드 통과.
- 네이티브 단위 52개 통과: 자체 DSP 신호와 큐 포화 대기·재개·정지·Flush·종료·오래된 패킷 거부 포함.
- 최종 네이티브 출력 통합 2개 통과: 실제 장치 버퍼 완료·음소거·탐색·일시정지·종료, 미래 PTS로 큐를 꽉 채우고 3초 길이 콜백을 추가해 생산자 대기와 중단 해제를 강제한다. 사용자 실제 파일의 장시간/특수 코덱 검사는 아니다.
- 큐 수정 전 Electron/DSP/음악/NAS/라디오 GUI 11개와 실제 WPF 회귀 6개 통과. 이 결과는 최종 큐 수정 후 GUI 재검사로 표현하지 않는다.
- 실제 공개 Groove Salad 스트림에서 DSP를 켜고 3.024549초 진행, 분석기 레벨 0.135073, 미디어 오류 없음 확인. 시험 창 물리 출력만 음소거했다. 헤드폰 청취/주관적 음질 평가가 아니다.
- 새 DSP 활성 영상 UI 검사는 영상/음성 출력과 MKV 전환 후 대화상자 탐색 가정 때문에 실패했다. 기존 WPF 소유 창 구조에 맞춰 검사 코드를 수정했으나 자동 승인 검토가 사용량 한도로 실패해 재실행하지 못했다. 최종 큐 수정의 GUI/실제 설치 검증도 미완료다. 승인 거절의 안전성 판단은 아니었다.

로그: scratchpad/dsp-native-unit.log, dsp-native-integration.log, dsp-native-publish-final.log, dsp-extension-e2e.log, dsp-native-ui.log, dsp-native-enabled-ui.log, dsp-live-radio.log. 빌드·게시 성공과 GUI/설치 성공을 구분한다. 아래는 기존 1.36.0 릴리스의 기록이다.

배포 생성: release/dsp-native-1.37.0-offline/의 설치형 247221639바이트(SHA-256 BC5E36876B165FCEFE7A1152C9A9521F405C6FB429C7B662949E86852EEC0FC4), 포터블 246958711바이트(SHA-256 D7A4B84E558D51BF41BCE86263F0BEBAAC20967FB6FD8E25991AE886464D0F23). 로컬 Electron 배포본을 재사용해 패키징 종료 코드 0을 확인했다. 양쪽 아카이브의 HongsPlayer 전체 모듈·VLC·FFmpeg·라이선스·app.asar 검사 통과, Main/Preload/UI 41개 파일이 현재 빌드와 바이트 일치했다. .sha256 파일 포함. GUI 실행·설치 마법사·외부 게시는 수행하지 않았다. 최종 단위 결과는 scratchpad/dsp-native-unit-final.log(52개 통과), 최종 패키지 로그는 dsp-final-package-offline.log / dsp-final-archive.log / dsp-final-payload.log다.

---

# HongsPlayer와 Hongs Spatial (1.36.0)

> 최신 1.36.0 재빌드에서는 앱 내 지정 SomaFM 직접 스트림에도 Web Audio DSP가 적용된다. HongsPlayer 0.2.10은 별도의 스테레오 PCM DSP 경로를 제공하며 Chromium의 HRTF 경로와 동일하지 않다. 방송 사이트·온라인 OTT·PC 전체 출력은 적용 범위가 아니다. 최신 패키지와 검증 결과는 [릴리스 노트](./RELEASE_NOTES.md)의 재빌드 항목에 기록했다. 아래는 초기 1.36.0의 설계와 검증 기록이다.

## 이름 변경과 호환

독립 플레이어 표시명·창 제목·메뉴·환경설정·오류·제품 메타데이터와 진입 파일을 **HongsPlayer**로 바꿨다. 네이티브 버전은 0.2.9, 실행 파일은 `HongsPlayer.exe`, 진입 어셈블리는 `HongsPlayer.dll`이다. VideoSlim의 실행 경로·모듈 탐지·배포 검증·빌드 스크립트·테마 리소스 참조도 연결했다.

기존 설정과 재생 기록을 보호하려고 내부 프로젝트 폴더·네임스페이스·제어 파이프·기본 `%LOCALAPPDATA%/NextPlayer` 데이터 경로는 유지한다. 이를 새 사용자 프로필로 이동하거나 덮어쓰지 않는다. `out/nextplayer`에서는 이전에 생성된 NextPlayer.exe/dll/deps/runtimeconfig/pdb 진입 파일만 제거한다. 내부 NextPlayer.Domain 등 라이브러리는 유지한다. 사용자 데이터나 원본을 삭제하는 작업이 아니다.

## 자체 DSP 적용 범위

**Hongs Spatial**은 Dolby 인증 제품이나 Atmos 디코더가 아닌 자체 스테레오/헤드폰용 효과다. 현재 적용 경로는 Chromium/Web Audio로 재생하는 앱 안의 음악·영상이다. HongsPlayer의 LibVLC 출력, 온라인 OTT·YouTube Music·온라인 라디오, PC 전체 소리에는 아직 연결하지 않았다. 해당 경로에 작동하는 토글을 만들지 않는다.

설정의 **Hongs Spatial · 자체 DSP**, 뮤직의 음악 파일 화면, 영상 재생의 **Hongs Spatial 음향 효과**에서 동일한 설정을 조절한다. 처음에는 꺼져 있다. 끄면 기존 10밴드 EQ 경로로 돌아가므로 별도로 설정한 EQ 값까지 초기화하는 기능은 아니다. 음악·영화/대사·헤드폰 입체·야간 청취 프리셋을 제공한다. 설정은 기존 비공개 앱의 로컬 저장소에 보관되며 실재생 그래프가 구독해 파일을 다시 열지 않고 반영한다.

## 신호 처리

```
원본 미디어 → 기존 10밴드 EQ → [원래 경로 / 자체 DSP] → 출력 분석기 → 장치
자체 DSP: 음성 대역 보정 → 다이내믹 압축·보상 → HRTF/짧은 잔향 → 피크 보호
```

- **음성 강조**: 180Hz 저역 셸프와 2.2kHz 존재감 필터를 조합한다. 최대 저역 -3dB·음성 대역 +6dB이며 강도에 따라 보간한다. AI 음성 분리·배경음 제거 기능은 아니다.
- **음량 평준화**: 기준 -24dB, 비율 3.5:1, knee 12dB, attack 20ms/release 300ms의 압축기와 1.6배 보상 게인을 사용한다. 조용한 소리를 보상하고 큰 소리와의 차이를 줄인다. 장기 LUFS 분석이나 파일 자체의 정규화는 하지 않는다.
- **리미터**: 설정 상한보다 3dB 낮은 압축 기준, 20:1·1ms/80ms와 최종 샘플 클램프를 조합한다. 상한은 -12~-0.3dBFS다. 샘플 피크 제한이며 인터샘플 True Peak 인증 리미터는 아니다.
- **헤드폰 공간음향**: 좌우를 분리해 가상 전방 스피커의 HRTF 렌더러에 넣고 원래 스테레오와 섞는다. 자체 생성한 120ms 잔향을 작게 더한다. 실제 Atmos 객체·높이 채널·헤드 트래킹이나 원본에 없는 다채널 정보를 복원하지 않는다. 외부 IR 음원을 다운로드하거나 상용 브랜드 효과를 복제하지 않는다.
- 파라미터와 원래 경로/효과 경로의 게인을 약 15ms 시정수로 완화한다. 그래프 구성에 실패하면 가능한 경우 원래 출력에 직접 연결하여 음소거를 피한다. 종료 시 설정 구독과 AudioContext를 해제한다. 네이티브 PCM 콜백이나 시스템 출력 장치를 교체하지 않는다.

멀티채널 원본을 유지하는 전문 출력 경로가 아니라 스테레오 DSP다. 실제 5.1/7.1 스피커·Atmos·비트스트림 패스스루·WASAPI 배타적 출력과 같은 것으로 표시하지 않는다. Windows Sonic/사용자가 활성화한 Dolby 출력과의 연동은 별도 장치·경로 검증이 필요하다.

## 이번 실행 검증

- HongsPlayer Release/자체 포함 게시: 경고 0·오류 0. 네이티브 단위 44개와 HongsPlayer.exe의 실제 환경설정·이중 자막 창 검사 2개 통과.
- Node 단위 8개: 새 진입 파일 탐지·공유 FFmpeg, 음악 파일 권한, DSP 설정 범위·저장 실패·구독 해제를 검사했다. 타입 검사·변경 경로 ESLint와 Electron 빌드 통과.
- DSP 실제 신호 검사 4개 통과. 48kHz/16비트 PCM WAV 합성 입력과 실제 Web Audio 출력 분석기를 관찰하며 처리 노드를 모의 구현하지 않는다. 테스트 창의 장치 출력은 음소거하여 큰 시험 신호가 스피커로 나오지 않게 했다.
  - 2.2kHz 음성 대역 RMS가 원래 신호의 1.4배 이상으로 증가하고, 효과를 끄면 원래 RMS의 10% 이내로 복귀한다. 재생 위치는 초기화되지 않는다.
  - 작은 신호가 1.25배 이상 보상되고 큰/작은 신호의 출력 비율이 20 미만으로 줄어든다.
  - EQ로 피크가 1.3을 넘도록 만든 입력을 -12dBFS 리미터로 처리하면 관측 샘플 피크가 0.254 미만이고 무음이 아니다. 끄면 원래 과도 신호로 복귀한다.
  - 좌 440Hz/우 880Hz 입력에서 공간음향이 반대쪽 귀에 만드는 440Hz 성분이 원래보다 10dB 이상 증가한다. 설정 화면·재로드에서도 값을 복원하고 떠난 그래프는 닫힌다.

실제 헤드폰 청취 평가, 장치별 주파수 응답, 장시간 부하, True Peak/LUFS 인증, 네이티브·OTT·OS 전체 DSP 검증은 아니다. 최종 패키지 검증은 릴리스 노트에 별도로 기록한다. 로그: scratchpad/hongsplayer-native-unit.log, hongsplayer-native-ui.log 및 DSP/패키지 검사 로그.

기술 근거: [Web Audio 표준](https://www.w3.org/TR/webaudio-1.0/), [Windows 공간음향](https://learn.microsoft.com/windows/win32/coreaudio/spatial-sound), [Dolby 라이선스](https://professional.dolby.com/licensing). 공식 Dolby 기술의 탑재·인증과 자체 음장 효과는 구분한다.

최종 Windows 배포본의 실제 신호·화면·통합 검사 **53개 모두 통과**했다. 설치형·포터블을 각각 풀어 새 HongsPlayer 실행 파일·런타임·VLC·FFmpeg·라이선스와 app.asar를 검사했고 모두 통과했다. Main/Preload/UI 39개 파일이 현재 빌드와 일치했다. 최종 배포 폴더는 release/hongs-dsp-1.36.0/이며 설치 마법사는 실행하지 않았다.
