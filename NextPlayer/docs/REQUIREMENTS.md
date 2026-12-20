# CODEX MASTER DEVELOPMENT PROMPT
## Project: Advanced Multimedia Player & Industrial Video Analysis Platform

### 1. 역할 및 최종 목표

당신은 15년 이상의 경력을 가진 Windows 데스크톱 애플리케이션 아키텍트이자 C#/.NET, WPF, FFmpeg, LibVLC, GPU 가속, 영상 처리, AI 음성인식 및 멀티미디어 시스템 전문 개발자입니다.

Daum PotPlayer의 주요 기능을 기능적 벤치마크로 삼아, 새로운 독립형 Windows 멀티미디어 플레이어를 설계하고 구현하십시오.

프로젝트 가칭은 **NextPlayer**입니다.

최종 목표:

1. 고성능 Windows 동영상 및 오디오 플레이어
2. 정밀한 프레임 단위 영상 분석
3. 영상 및 오디오 캡처·녹화
4. AI 음성인식 기반 자막 자동 생성
5. 한국어·영어·중국어·베트남어 자막 번역
6. 영상 화질·음향 개선
7. URL 및 네트워크 스트리밍
8. 재생목록, 북마크 및 구간 관리
9. 제조업 설비 영상 분석
10. 향후 AI 영상 분석 시스템으로 확장 가능한 모듈형 아키텍처

**중요:** PotPlayer의 소스코드, 아이콘, 로고, 고유 디자인 또는 라이선스로 보호되는 자산을 복제하지 마십시오. 공개적으로 알려진 기능을 참고하되 독립적인 코드와 UI로 구현하십시오.

### 2. 기본 개발 원칙

- 실제 컴파일 및 실행 가능한 소스코드를 작성하십시오.
- 화면만 동작하는 Mock Application을 만들지 마십시오.
- 버튼과 메뉴는 실제 기능에 연결되어야 합니다.
- 불가능하거나 미구현된 기능은 작동하는 것처럼 표시하지 마십시오.
- 기능은 인터페이스와 구현 클래스를 분리하십시오.
- MVVM 패턴을 적용하십시오.
- Dependency Injection을 적용하십시오.
- 비동기 작업에는 CancellationToken을 적용하십시오.
- 작업 진행률과 오류 내용을 사용자에게 표시하십시오.
- 프로그램 종료 시 FFmpeg 프로세스 및 미디어 자원을 정상 해제하십시오.
- 장시간 영상과 대용량 파일을 안정적으로 처리하십시오.
- UI 스레드에서 디코딩 및 인코딩 작업을 직접 실행하지 마십시오.
- 개발은 단계별로 진행하되 각 단계의 실제 실행 결과를 검증하십시오.

### 3. 기술 스택

기본 환경:

- Language: C#
- Framework: .NET 10
- Desktop UI: WPF
- Architecture: MVVM + Clean Architecture
- MVVM Toolkit: CommunityToolkit.Mvvm
- Dependency Injection: Microsoft.Extensions.DependencyInjection
- Logging: Serilog
- Local Database: SQLite
- ORM: Entity Framework Core
- Media Playback: LibVLCSharp
- Media Processing: FFmpeg / FFprobe
- AI Speech Recognition: Whisper 계열 엔진
- Image Processing: OpenCvSharp
- Settings: JSON
- Testing: xUnit
- CI: GitHub Actions

외부 라이브러리의 버전, 라이선스, .NET 10 및 Windows 호환성을 확인한 후 실제 설치 가능한 안정 버전을 선택하십시오.

C#과 Python을 연동할 필요가 있는 AI 기능은 별도 프로세스로 분리하십시오. Python을 필수 런타임으로 강제하지 않는 배포 방식도 검토하십시오.

### 4. 솔루션 구조

다음 구조를 기준으로 프로젝트를 생성하십시오.

```text
NextPlayer/
├── src/
│   ├── NextPlayer.Desktop/
│   │   ├── Views/
│   │   ├── ViewModels/
│   │   ├── Controls/
│   │   ├── Converters/
│   │   ├── Themes/
│   │   └── Assets/
│   ├── NextPlayer.Application/
│   │   ├── Interfaces/
│   │   ├── Services/
│   │   ├── Commands/
│   │   ├── DTOs/
│   │   └── Events/
│   ├── NextPlayer.Domain/
│   │   ├── Entities/
│   │   ├── Enums/
│   │   └── Models/
│   ├── NextPlayer.Infrastructure/
│   │   ├── Playback/
│   │   ├── FFmpeg/
│   │   ├── Persistence/
│   │   ├── Network/
│   │   └── Configuration/
│   ├── NextPlayer.AI/
│   │   ├── SpeechRecognition/
│   │   ├── Translation/
│   │   └── VideoAnalysis/
│   └── NextPlayer.Contracts/
├── tests/
│   ├── NextPlayer.UnitTests/
│   ├── NextPlayer.IntegrationTests/
│   └── NextPlayer.UITests/
├── docs/
├── scripts/
├── tools/
├── .github/workflows/
└── NextPlayer.sln
```

프로젝트 간 참조는 순환 의존성이 없어야 합니다.

### 5. 사용자 인터페이스

Windows용 전문 멀티미디어 플레이어 UI를 설계하십시오.

디자인 요구사항:

- 다크 모드 기본
- 라이트 모드 선택 가능
- 미니멀하고 전문적인 디자인
- DPI 및 고해상도 모니터 대응
- 창 크기 자동 조정
- 전체 화면 재생
- 테두리 없는 재생 모드
- 다중 모니터 지원
- 사용자 지정 단축키
- 마우스 제스처
- 키보드 중심 조작
- 접근성 고려

메인 화면 구성:

1. 중앙 영상 재생 영역
2. 하단 재생 컨트롤
3. 재생 진행 슬라이더
4. 재생 시간 / 전체 시간
5. 재생 속도 표시
6. 볼륨 컨트롤
7. 자막 선택
8. 오디오 트랙 선택
9. 전체 화면 버튼
10. 우측 재생목록 패널
11. 북마크 패널
12. 프레임 분석 패널
13. AI 자막 패널
14. 미디어 속성 및 기술 정보 패널

영상 위에서 마우스 오른쪽 버튼을 누르면 기능별 컨텍스트 메뉴가 나타나도록 구현하십시오.

### 6. MODULE 01 — 미디어 재생 엔진

다음 포맷을 우선 지원하십시오.

동영상 컨테이너:

- MP4
- MKV
- AVI
- MOV
- WMV
- WebM
- FLV
- MPEG
- TS
- M2TS

대표 영상 코덱:

- H.264
- H.265/HEVC
- AV1
- VP9
- MPEG-2

오디오:

- MP3
- AAC
- WAV
- FLAC
- OGG
- OPUS

기능:

- 파일 열기
- 폴더 열기
- 드래그 앤 드롭
- 재생 / 일시정지 / 정지
- 이전 파일 / 다음 파일
- 자동 다음 파일 재생
- 반복 재생
- 전체 화면
- 재생 위치 이동
- 다중 오디오 트랙 선택
- 내장 자막 선택
- 파일별 재생 위치 기억
- 마지막 재생 위치 복원
- 미디어 디코딩 오류 표시

4K, 8K, HDR, 10-bit 및 하드웨어 디코딩은 사용자의 하드웨어와 미디어 엔진이 지원하는 범위에서 동작하도록 구현하십시오.

지원되지 않는 하드웨어 기능은 자동으로 비활성화하거나 적절한 대체 방식을 사용하십시오.

### 7. MODULE 02 — 고급 재생 제어

다음 기능을 구현하십시오.

- 0.1x~4.0x 배속 조절
- 0.1x 단위 변경
- 사용자 지정 배속 프리셋
- 이전 프레임 이동
- 다음 프레임 이동
- 지정 시간 이동
- 지정 프레임 이동
- 키프레임 탐색
- A-B 구간 반복
- 자막 구간 반복
- 챕터 이동
- 북마크 추가 / 수정 / 삭제
- 북마크 이름 지정
- 북마크 데이터베이스 저장

프레임 이동 기능은 중요한 개발 대상입니다.

일반적인 시간 기반 Seek를 수행했다고 해서 정확하게 한 프레임 이동했다고 판단하지 마십시오.

영상의 PTS, time base, 가변 프레임레이트(VFR), B-frame 및 키프레임 구조를 고려하십시오.

기본 플레이어 엔진에서 정확한 프레임 이동이 불가능할 경우 별도의 FFmpeg 기반 정밀 프레임 분석 모드를 구현하십시오.

### 8. MODULE 03 — 영상 처리

실시간 화면 표시 기능:

- Brightness
- Contrast
- Saturation
- Hue
- Gamma
- Sharpness
- Blur
- Denoise
- Deinterlace
- Rotation
- Horizontal Flip
- Vertical Flip
- Crop
- Aspect Ratio
- Zoom
- Pan

사용자 설정 프리셋:

- Original
- Bright
- High Contrast
- Sharpen
- Low Light
- Industrial Inspection

영상 효과는 가능하면 GPU 경로를 사용하고, 지원되지 않는 환경에서는 CPU 기반 대체 처리를 제공합니다.

재생 화면에 적용된 필터와 실제 출력 파일에 인코딩되는 필터를 명확히 구분하십시오.

### 9. MODULE 04 — 오디오 처리

기능:

- 볼륨 조절
- 음소거
- 오디오 트랙 전환
- 좌우 채널 선택
- 스테레오 / 모노 출력
- 이퀄라이저
- ReplayGain
- 볼륨 정규화
- 오디오 싱크 조정
- 음성 강조
- 지원되는 범위의 노이즈 감소
- 오디오 출력 장치 선택
- 오디오 파일 추출

음성 강조 및 잡음 감소는 실제 지원 DSP 또는 별도 오디오 처리 엔진을 연결하십시오.

### 10. MODULE 05 — 자막 시스템

자막 지원 형식:

- SRT
- SMI
- ASS
- SSA
- VTT
- 지원 가능한 내장 자막

기능:

- 자막 자동 검색
- 자막 수동 불러오기
- 자막 언어 선택
- 다중 자막
- 자막 스타일
- 글자 크기 / 위치
- 자막 배경
- 자막 싱크
- 자막 편집
- 자막 검색
- SRT 저장
- 자막 형식 변환

자막 편집 화면에는 다음 항목을 표시하십시오.

- Index
- Start Time
- End Time
- Duration
- Original Text
- Translated Text

사용자가 수정한 자막은 별도 저장하고 원본 파일을 자동 덮어쓰지 마십시오.

### 11. MODULE 06 — AI 음성인식

Whisper 계열 엔진을 연동하십시오.

지원 대상 언어:

- Korean
- English
- Chinese
- Vietnamese
- Japanese
- Auto Detection

처리 과정:

1. 미디어 로드
2. 음성 트랙 추출
3. 음성 구간 감지
4. Whisper 모델 실행
5. 텍스트 및 시간 정보 생성
6. 자막 세그먼트 구성
7. SRT / VTT 저장
8. 자막 미리보기
9. 사용자 수정

요구사항:

- 처리 진행률 표시
- 작업 취소
- 모델 선택
- CPU / GPU 실행 모드
- 언어 선택
- 긴 영상 처리
- 오류 복구
- 작업 로그
- 모델 파일 관리
- 로컬 처리 우선

AI 모델이 설치되지 않은 경우 정확한 설치 안내를 제공하십시오.

녹음이나 영상 데이터는 사용자의 동의 없이 외부 서비스로 전송하지 마십시오.

### 12. MODULE 07 — AI 자막 번역

번역 언어:

- 한국어
- 영어
- 중국어
- 베트남어
- 일본어

번역 서비스는 교체 가능한 인터페이스로 설계하십시오.

```csharp
public interface ISubtitleTranslationService
{
    Task<IReadOnlyList<TranslatedSubtitle>>
        TranslateAsync(
            IReadOnlyList<SubtitleSegment> segments,
            string sourceLanguage,
            string targetLanguage,
            CancellationToken cancellationToken);
}
```

필수 조건:

- 번역 원문 유지
- 번역 결과 저장
- 원문과 번역 동시 표시
- 자막 시간 정보 유지
- 번역 실패 구간 재시도
- API Key 보안 저장
- 요청량 제한 처리
- 번역 캐시
- 전문 용어 사전
- 사용자 수정 결과 보존

기계 설비 전문 용어를 등록하는 Custom Dictionary 기능도 설계하십시오.

### 13. MODULE 08 — 이미지 캡처

기능:

- 현재 프레임 저장
- 원본 해상도 캡처
- 표시 화면 캡처
- JPEG / PNG 저장
- 클립보드 복사
- 연속 프레임 추출
- 시간 간격별 캡처
- 썸네일 Contact Sheet 생성
- 이미지 파일명 규칙 설정
- 캡처 경로 설정
- 캡처 시점 기록

연속 캡처는 메모리 사용량을 제한하는 스트리밍 방식으로 구현하십시오.

### 14. MODULE 09 — 영상 구간 추출 및 녹화

FFmpeg 기반 기능:

- 시작 시간 지정
- 종료 시간 지정
- 영상 구간 추출
- 오디오만 추출
- 무손실 Stream Copy 모드
- 재인코딩 모드
- 해상도 변경
- 비트레이트 변경
- FPS 변경
- 압축 코덱 변경
- 출력 파일 크기 예상
- 작업 진행률
- 취소
- 출력 파일 검증

무손실 Stream Copy는 키프레임 구조로 인해 컷 위치가 정확하지 않을 수 있습니다.

정확한 프레임 절단이 필요하면 재인코딩 모드를 사용하도록 설계하십시오.

인코딩 출력 프로필:

- Original Quality
- High Quality
- Balanced
- Small File
- Custom

원본 파일은 명시적인 사용자 승인 없이 수정하거나 삭제하지 마십시오.

### 15. MODULE 10 — 네트워크 스트리밍

지원 목표:

- HTTP
- HTTPS
- HLS / M3U8
- MPEG-DASH
- RTSP
- 네트워크 공유 폴더
- 인증이 필요한 미디어 URL

기능:

- URL 입력
- 스트리밍 열기
- 연결 상태 표시
- 버퍼링 상태
- 재연결
- 연결 오류 메시지
- 타임아웃 설정
- 네트워크 스트림 중지

지원 여부는 실제 미디어 엔진과 서버 프로토콜로 검증하십시오.

DRM 우회나 접근 권한 우회 기능은 구현하지 마십시오.

### 16. MODULE 11 — 재생목록

기능:

- 목록 추가 / 삭제
- 순서 이동
- 드래그 앤 드롭
- 검색
- 파일 경로 확인
- 중복 제거
- 자동 다음 파일 재생
- 반복 / 셔플
- M3U 목록 가져오기
- 목록 내보내기
- 최근 재생 목록
- 즐겨찾기
- 폴더별 자동 분류

대용량 목록에서도 UI가 느려지지 않도록 가상화된 리스트를 적용하십시오.

### 17. MODULE 12 — 산업용 영상 분석

별도의 Industrial Analysis Mode를 개발하십시오.

목적은 공장 생산설비 및 작업 동영상 분석입니다.

기능:

1. 정밀 프레임 탐색
2. 영상 구간 북마크
3. 작업 사이클 수동 지정
4. 시작/종료 이벤트 기록
5. 작업 소요시간 계산
6. 여러 사이클 평균 계산
7. 최대/최소 시간
8. 사이클별 비교
9. 분석 구간 이미지 추출
10. 분석 결과 CSV 출력
11. 분석 결과 Excel 출력
12. 분석 프로젝트 저장 및 불러오기

분석 데이터 예시:

```text
Video: quilting_machine_test.mp4

Cycle 1:
Start: 00:01:10.250
End:   00:01:22.480
Duration: 12.230 seconds

Cycle 2:
Start: 00:01:22.480
End:   00:01:34.810
Duration: 12.330 seconds
```

분석 결과:

- Cycle Count
- Average Duration
- Minimum Duration
- Maximum Duration
- Standard Deviation
- Theoretical Production per Hour
- Theoretical Production per 8 Hours

계산식:

```text
AverageCycleSeconds = TotalCycleSeconds / CycleCount

ProductionPerHour = 3600 / AverageCycleSeconds

ProductionPer8Hours = 28800 / AverageCycleSeconds
```

위 계산은 정지시간, 준비시간, 고장시간, 작업자 대기시간 등을 제외한 이론 생산량임을 명시하십시오.

자동 작업 사이클 검출과 객체 추적은 향후 AI 모듈로 분리하여 확장할 수 있도록 인터페이스만 먼저 설계하십시오.

### 18. MODULE 13 — 데이터베이스

SQLite를 사용하십시오.

필수 테이블:

- MediaFiles
- Playlists
- PlaylistItems
- Bookmarks
- PlaybackHistory
- SubtitleFiles
- SubtitleSegments
- TranslationCache
- CaptureHistory
- ExportJobs
- AnalysisProjects
- AnalysisCycles
- ApplicationSettings

각 테이블은 적절한 Primary Key, Foreign Key, Unique Constraint, Index를 가져야 합니다.

EF Core Migration을 적용하십시오.

분석 프로젝트와 북마크 데이터는 원본 영상의 경로가 변경되어도 사용자가 다시 연결할 수 있도록 설계하십시오.

### 19. MODULE 14 — 설정 시스템

설정 분류:

- General
- Playback
- Video
- Audio
- Subtitle
- AI
- Capture
- Recording
- Network
- Analysis
- Keyboard Shortcuts
- Appearance
- Advanced

기능:

- 설정 저장
- 기본값 복원
- JSON 내보내기
- JSON 가져오기
- 유효성 검사
- 설정 마이그레이션
- 민감 정보 보호

API Key, 인증 토큰 및 비밀번호는 일반 JSON 설정 파일에 평문으로 저장하지 마십시오. Windows DPAPI 등 적절한 보호 방식을 적용하십시오.

### 20. 오류 처리 및 안정성

다음 상황을 반드시 처리하십시오.

- 파일 없음
- 지원하지 않는 코덱
- 손상된 미디어
- 오디오 장치 없음
- GPU 가속 실패
- 스트리밍 연결 실패
- 파일 읽기 권한 없음
- 출력 디스크 공간 부족
- FFmpeg 실행 실패
- AI 모델 없음
- AI 모델 메모리 부족
- 번역 API 실패
- 프로그램 종료 중 작업 실행
- 영상 재생 중 파일 변경
- 재생목록 파일 이동 또는 삭제

오류는 사용자용 메시지와 상세 개발 로그로 분리하십시오.

예외 내용을 무조건 무시하거나 빈 catch 블록으로 숨기지 마십시오.

### 21. 테스트 요구사항

필수 테스트:

- 단위 테스트
- 서비스 통합 테스트
- 데이터베이스 테스트
- 미디어 파일 로딩 테스트
- 재생목록 테스트
- 자막 파싱 테스트
- 시간 계산 테스트
- A-B 반복 테스트
- 프레임 계산 테스트
- FFmpeg 프로세스 취소 테스트
- 잘못된 파일 경로 테스트
- 설정 내보내기·가져오기 테스트

영상 프레임 분석은 CFR 영상과 VFR 영상을 구분하여 테스트하십시오.

테스트 데이터는 라이선스 문제가 없는 샘플을 사용하십시오.

### 22. 개발 우선순위

**PHASE 1 — 실행 가능한 기본 플레이어**

- 솔루션 생성
- WPF UI
- 재생 엔진
- 파일 열기
- 재생 / 정지
- Seek
- 볼륨
- 전체 화면
- 재생목록
- 설정 저장

완료 기준: 사용자가 MP4 또는 MKV 파일을 열어 실제 재생할 수 있어야 합니다.

**PHASE 2 — 고급 재생 기능**

- 배속
- 프레임 탐색
- A-B 반복
- 북마크
- 자막
- 미디어 정보
- 단축키

**PHASE 3 — 캡처 및 영상 처리**

- 이미지 캡처
- 썸네일 시트
- 영상 구간 추출
- 음성 추출
- FFmpeg 작업 관리자

**PHASE 4 — AI**

- Whisper 음성인식
- 자막 생성
- 번역
- AI 모델 관리

**PHASE 5 — 산업용 분석**

- 작업 사이클 분석
- 통계
- 분석 프로젝트
- CSV/Excel 보고서

**PHASE 6 — 고급 기능 및 품질 개선**

- 네트워크 스트리밍
- 영상 필터
- 음향 처리
- 단축키 커스터마이징
- 성능 최적화
- 배포 패키지

### 23. Codex 작업 수행 지침

작업을 단순 설명으로 끝내지 마십시오.

실제 프로젝트 파일을 생성하고 다음 과정을 수행하십시오.

1. 현재 저장소 및 실행 환경 확인
2. 아키텍처 문서 작성
3. 프로젝트 및 솔루션 생성
4. NuGet 의존성 설치
5. 핵심 인터페이스 구현
6. 재생 엔진 구현
7. View 및 ViewModel 구현
8. 실제 기능 연결
9. 테스트 작성
10. 빌드 실행
11. 오류 수정
12. 테스트 재실행
13. 실행 방법 문서화
14. 다음 단계 구현

기존 파일이 있다면 먼저 분석하고 사용자의 작업을 임의로 덮어쓰지 마십시오.

실제 환경에서 사용할 수 없는 라이브러리나 도구가 있으면 해당 사실을 정확하게 보고하고 대체 구현을 선택하십시오.

### 24. 완료 및 검증 기준

각 기능이 완료되었다고 주장하기 전에 아래 조건을 확인하십시오.

- 빌드 성공
- 관련 테스트 통과
- 실제 구현 확인
- 버튼과 ViewModel Command 연결 확인
- 예외 처리 확인
- 리소스 정리 확인
- 실행 환경의 제약 명시

테스트를 실행할 수 없는 환경이라면 테스트하지 못했다고 정확히 기록하십시오.

테스트를 실행하지 않고 테스트 통과라고 보고하지 마십시오.

### 25. 최종 결과물

제출할 결과물:

1. 전체 소스코드
2. Visual Studio 솔루션
3. 프로젝트 구조 문서
4. 시스템 아키텍처 문서
5. 기능 명세서
6. 데이터베이스 스키마
7. 설치 가이드
8. 빌드 가이드
9. 사용자 매뉴얼
10. 단축키 목록
11. 테스트 코드
12. 테스트 결과
13. 외부 라이브러리 및 라이선스 목록
14. 기능 구현 현황표
15. 미구현 기능 및 기술적 한계 목록

### 26. 지금 즉시 수행할 작업

먼저 PHASE 1의 전체 기능을 실제로 구현하십시오.

시작 순서:

1. 현재 개발 환경과 저장소 확인
2. 기술 스택 호환성 및 의존성 검증
3. NextPlayer.sln 생성
4. 전체 프로젝트 구조 생성
5. 메인 플레이어 UI 제작
6. 실제 LibVLCSharp 재생 엔진 연결
7. MP4/MKV 재생 구현
8. Seek 및 볼륨 조절
9. 재생목록 구현
10. 설정 저장
11. 단위 테스트 작성
12. 빌드 및 실행 검증

PHASE 1 완료 후 구현된 기능과 한계를 보고하고, PHASE 2에 필요한 다음 작업을 명확하게 정리하십시오.

**최종 지시: 계획 문서만 작성하지 말고 실제 동작 가능한 NextPlayer 프로그램의 개발을 시작하십시오.**
