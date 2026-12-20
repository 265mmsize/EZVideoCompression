# Plex와 VideoSlim의 NAS 라이브러리 관리 비교

조사일: 2026-11-28. 비교 대상: Plex 공식 문서와 VideoSlim Desktop 1.30.2 현재 소스.

## 판단

Plex는 호환 NAS 또는 PC에서 실행하는 Plex Media Server와 재생 앱으로 구성된다. NAS에 보관한 개인 영상을 영화·시리즈 등의 라이브러리로 관리할 수 있다. VideoSlim도 포스터·작품 정보·시청 기록 중심의 NAS 라이브러리로 확장할 수 있다. 현재 앱에는 기본 컬렉션이 있으나 Plex의 자동화·시리즈 구조·여러 기기 공유까지 구현한 상태는 아니다. [Plex 개요](https://support.plex.tv/articles/200288286-what-is-plex/)

이번 작업은 자료·소스 검토다. Plex 설치, NAS 실장비 연결, API 실서버 호출, 성능 측정, 앱 기능 구현·빌드를 수행하지 않았다. 특정 NAS 모델의 지원·트랜스코딩 성능도 확정하지 않는다.

## Plex를 NAS와 사용하는 구조

두 가지 구성이 가능하다.

- NAS에서 Plex Media Server 실행: NAS 모델과 패키지 호환성을 확인하고, 서버가 미디어 공유 폴더를 읽을 수 있게 설정한다.
- PC에서 Plex Media Server 실행: PC가 접근 가능한 NAS 공유 폴더를 미디어 소스로 사용한다. 서버 PC는 재생 서비스가 필요한 동안 켜져 있어야 한다.

Synology 공식 안내에는 DSM의 `PlexMediaServer` 시스템 내부 사용자에 미디어 공유 폴더의 읽기 또는 읽기/쓰기 권한을 부여하는 절차가 있다. 단순 감상과 파일 변경 권한은 구분해야 한다. [Synology 설치 안내](https://kb.synology.com/en-us/DSM/tutorial/How_to_transfer_video_files_from_Video_Station_to_Plex_Media_Server), [Plex NAS 호환 목록](https://support.plex.tv/articles/201373803-nas-compatibility-list/)

NAS에서 서버를 실행할 때, 원본을 그대로 재생하는 Direct Play와 서버가 형식을 바꾸는 트랜스코딩은 요구 성능이 다르다. 실제 코덱·클라이언트·대역폭·자막 조건에 따라 달라지므로 NAS 이름이나 GPU 인코더 탐지만으로 재생 가능 여부를 판단하면 안 된다. [Plex NAS 적합성 안내](https://support.plex.tv/articles/201373793-is-plex-media-server-on-a-nas-right-for-me/)

## 관리 방식의 핵심

Plex는 등록 폴더를 스캔해 미디어를 찾고 작품 정보를 연결한다. 파일 변화 확인인 **Scan Library Files**와 포스터·설명 갱신인 **Refresh Metadata**를 구분한다. 자동 파일 변경 감지는 로컬 파일시스템 중심이며, SMB/NFS 등 네트워크 공유에서는 일반적으로 동작하지 않을 수 있다. 이런 경우 주기적 스캔을 사용할 수 있다. [스캔과 메타데이터 갱신](https://support.plex.tv/articles/200289306-scanning-vs-refreshing-a-library/)

이는 NAS 파일을 실제로 복사·이동·이름 변경하는 작업과 구분해야 한다. 라이브러리 분류를 바꿨다는 이유만으로 원본 폴더를 재배치하는 설계는 권하지 않는다. Plex도 저장 위치를 바꿀 때 라이브러리 경로와 재스캔, 휴지통 설정 등을 고려하는 별도 절차를 안내한다. [저장 위치 변경](https://support.plex.tv/articles/201154537-move-media-content-to-a-new-location/)

## 기능 비교

| 항목 | Plex 문서에서 확인한 기능 | VideoSlim 1.30.2 소스에서 확인한 범위 |
| --- | --- | --- |
| NAS 폴더 등록 | 서버 라이브러리에 폴더 연결 | 내부망 SMB 등록·계정 보관·컬렉션 연결 |
| 포스터·작품 정보 | 스캔·매칭·메타데이터 갱신 | 포스터 카드, 정보 편집, 로컬 NFO 일부, 사용자 확인을 거치는 TMDB 연결 |
| 새 파일 반영 | 자동/주기/수동 스캔 | 수동 갱신과 분석 큐, 크기·수정 시각이 같은 파일의 재분석 생략. 주기적 전체 라이브러리 갱신은 미구현 |
| 잘못 연결한 작품 수정 | Match / Fix Match | TMDB 후보 선택과 수동 정보 수정. 자동 매칭·보류 항목 작업 흐름은 미구현 |
| 시리즈·시즌·에피소드 | TV 라이브러리와 명명 규칙 | 시리즈 계층 모델 미구현. 현재 영화/개인 영상 중심 |
| 사용자 컬렉션 | 수동·스마트·자동 컬렉션 | 나의 목록·장르·시청 상태 필터. 사용자 컬렉션과 저장형 스마트 조건은 미구현 |
| 이어보기·시청 상태 | 서버가 개인 미디어 이용을 관리 | 현재 PC의 네이티브 재생 위치·시청 상태 보관. 기기/사용자 간 동기화 미구현 |
| 파일 이동·이름 변경 | 위치 변경 후 라이브러리 반영 절차 필요 | NAS 파일 관리에서 이동·복사·이름 변경 지원. 라이브러리 경로·영화 정보·시청 기록의 자동 이전은 미구현 |
| TV·모바일 등 재생 | 서버와 여러 재생 앱 | Windows 데스크톱 앱. 미디어 제공 서버와 다른 기기용 클라이언트 미구현 |
| Plex 서버 직접 연결 | 공식 PMS API 제공 | Plex 커넥터 미구현 |

Plex의 상세 근거: [작품 매칭 수정](https://support.plex.tv/articles/201018497-fix-match-match/), [TV 파일 명명·구조](https://support.plex.tv/articles/naming-and-organizing-your-tv-show-files/), [컬렉션](https://support.plex.tv/articles/201273953-collections/), [Plex Media Server API](https://developer.plex.tv/pms/).

## 현재 코드에서 중요한 차이

- `CinemaService`와 `cinema_movies`는 `path_key`에 작품 정보·포스터·시청 위치를 연결한다. `LibraryIndexer`도 경로로 기존 항목을 찾는다. 파일 이동 시 같은 작품을 안정적으로 추적하는 별도 ID/파일 위치 모델이 필요하다.
- NAS 파일 관리 문서에도 이동·이름 변경 뒤 라이브러리 경로를 자동 갱신하지 않으므로 재스캔이 필요하다고 명시돼 있다. 폴더 정리를 자주 하는 사용자에게 우선 보완할 부분이다.
- `LibraryIndexer`에는 분석 큐와 변경 파일 재분석이 있지만, 백그라운드 주기 스캔 서비스는 없다. 불완전한 스캔에서 기존 항목을 일괄 없음 처리하지 않는 방어는 이미 있다.
- 영화 정보 공급자는 사용자 선택형 TMDB이며 외부 조회는 기본 꺼짐이다. 기존 로컬 NFO 파서는 전체 Plex/Kodi NFO 호환성을 보장하지 않는다.
- `NasWorkspaceSession`은 탭 복귀를 위한 표시 캐시다. NAS 서버나 영구 동기화 서비스를 대신하지 않는다.

검토한 파일: [영화 서비스](../src/main/services/library/CinemaService.ts), [인덱서](../src/main/services/library/LibraryIndexer.ts), [영화 계약](../src/shared/cinema.ts), [폴더 관리 UI](../src/renderer/features/cinema/LibrarySourcesDialog.tsx), [NAS 세션](../src/renderer/features/nas/nasWorkspaceSession.ts), [NAS 파일 관리 경계](NAS_FILE_MANAGER.md).

## 이 프로젝트에 권하는 구현 순서

아래는 공식 제품 기능에 대한 진술과 구분되는 설계 제안이다.

1. **라이브러리 종류와 등록 흐름**: 영화 / 시리즈 / 개인 영상을 구분하고 NAS·PC 등록을 한 흐름으로 제공한다. 등록 후 스캔 상태·실패 원인·마지막 성공 시각을 명확하게 표시한다.
2. **원본 위치와 작품 ID 분리**: 작품 ID와 실제 파일 위치를 별도 관리한다. 앱 내부 이동·이름 변경은 성공한 파일별로 DB 연결을 갱신하고, 외부 이동은 크기·시각·추가 식별 정보로 재연결 후보를 찾는다. 파일명이나 일부 해시만으로 자동 병합하지 않는다. 포스터·시청 기록을 보존한다.
3. **주기적 변경 확인**: 내부망 SMB는 알림 감지만 신뢰하지 않고 선택형 15/30/60분 재검사를 제공한다. 현재 변경 파일 재분석 경로를 재사용하고 중복 스캔·부하·취소·연결 실패를 제어한다. NAS 응답 실패를 파일 삭제로 처리하지 않는다.
4. **작품 정보 연결 자동화**: 원문 파일명·연도·명시적 제공자 ID를 사용한다. 확실한 후보와 확인이 필요한 후보를 나누고, 수동 수정 필드를 보호한다. 온라인 조회는 기존처럼 별도 허용을 받으며 로컬 NFO/포스터만 쓰는 모드도 유지한다.
5. **시리즈와 컬렉션**: Show → Season → Episode 구조, 시리즈 이어보기, 다중 선택 정리, 사용자 컬렉션·스마트 필터를 추가한다. 실제 NAS의 폴더 이동과 화면의 작품 분류는 별도 작업으로 제공한다.

현 사용 범위가 Windows·내부망 감상이라면 NAS는 원본 저장, PC 앱은 목록·포스터·검색·기록, 통합 NextPlayer는 재생을 담당하는 현재 구조를 확장하는 것이 적합하다. TV·모바일에서 같은 목록과 기록을 공유하려면 상시 실행 서버와 인증·클라이언트 계층이 추가로 필요하다.

## 기존 Plex 서버와 연동하는 대안

Plex가 이미 구성돼 있다면 공식 PMS API를 통한 목록·메타데이터 연결도 기술적으로 검토할 수 있다. 현재는 구현되지 않았다. 공식 인증 문서의 신규 앱용 PIN/JWT 흐름과 서버 버전 호환성, 권한 범위, 토큰 암호화·갱신·잠금 시 폐기, 중복 시청 기록 충돌을 별도로 설계해야 한다. Synology 서버의 `/volume1/...`와 Windows의 `\\NAS\\...` 파일 경로도 매핑해야 한다. Plex 내부 SQLite를 직접 수정하는 방법은 권하지 않는다. [공식 API·인증](https://developer.plex.tv/pms/)

## 비용과 내부망 조건

공식 안내상 Plex Media Server 기본 기능과 같은 로컬 네트워크의 개인 영상 재생은 무료 범위다. 하드웨어 가속 트랜스코딩 등은 Plex Pass 기능이고, 외부망 개인 영상 재생에는 별도 구독 조건이 있다. 이번 요구인 내부망 라이브러리 관리와 구분한다. [무료/유료 기능](https://support.plex.tv/articles/202526943-plex-free-vs-paid/), [외부 재생 조건](https://support.plex.tv/articles/requirements-for-remote-playback-of-personal-media/)

내부망 NAS 접근과 인터넷 메타데이터 조회는 별도 정책으로 다룬다. 포스터·줄거리 자동 조회나 Plex 계정·새 API 인증이 필요한 경로를 완전한 인터넷 차단 운용과 동일하다고 가정하지 않는다. NAS 모델·DSM 버전, 실제 파일 수·규모, 영화/시리즈/개인 영상 비중을 확인해야 구체적인 장비 설치·성능 계획을 확정할 수 있다.
