# 데이터베이스 스키마

SQLite + EF Core 10.0.15. `Persistence/Migrations/*_InitialPlayer.cs`와 ModelSnapshot이 실제 migration 소스다. 앱 시작 시 `MigrateAsync`를 호출한다. JSON 설정 파일은 별도다.

| 테이블          | 열·제약                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| MediaFiles      | Id GUID PK, CanonicalPath UNIQUE index, Path                                                                                               |
| Playlists       | Id integer PK, Name. Phase 1은 기본 목록 Id=1                                                                                              |
| PlaylistItems   | Id integer PK, PlaylistId FK→Playlists, MediaFileId FK→MediaFiles, Position. UNIQUE(PlaylistId, Position), UNIQUE(PlaylistId, MediaFileId) |
| PlaybackHistory | MediaFileId PK/FK→MediaFiles, PositionMs, UpdatedUtc indexed                                                                               |
| Bookmarks | Id GUID PK, MediaFileId FK→MediaFiles, TimeMs, Name(120), INDEX(MediaFileId,TimeMs). AdvancedPlayback migration 추가 |

FK 삭제 정책은 Cascade다. 목록 제거는 원본·미디어 기록·북마크를 삭제하지 않는다. 목록 저장은 트랜잭션이며 중복 경로를 제외한다. 경로는 Windows 절대 경로의 대소문자 정규화 키다. Phase 2 명시적 재연결은 MediaFiles의 GUID를 유지하고 경로만 갱신해 북마크·목록·위치를 유지한다. 다른 기록의 경로를 덮어쓰지 않는다.

후속 migration 대상: SubtitleFiles, SubtitleSegments, TranslationCache, CaptureHistory, ExportJobs, AnalysisProjects, AnalysisCycles, ApplicationSettings.
