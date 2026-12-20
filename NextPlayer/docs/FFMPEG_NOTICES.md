# FFmpeg / FFprobe

Phase 2에는 기존 저장소의 FFmpeg 6.0 Windows x64 gyan.dev essentials 실행 파일을 변경 없이 복사한다. 이 빌드는 libx264/libx265 등을 포함하는 GPL v3 구성이다. LGPL 전용 빌드라고 표현하지 않는다.

`licenses/ffmpeg/COPYING.GPLv3`에 전문을 포함한다. 실행 파일의 원 출처와 고정 해시는 상위 저장소 `scripts/fetch-ffmpeg-win.mjs`를 따른다. FFmpeg 소스: https://ffmpeg.org/releases/ffmpeg-6.0.tar.xz, 빌드 배포처: https://www.gyan.dev/ffmpeg/builds/ . 외부 배포 전 정확한 대응 소스 및 빌드 구성요소의 제공 조건을 이행해야 한다. 이 로컬 개발 패키지는 그 의무의 이행 완료를 인증하지 않는다.

동영상 분석은 별도 프로세스에서 수행한다. 취소·종료 시 이 앱이 시작한 프로세스만 종료하며 시스템 FFmpeg 프로세스를 이름으로 일괄 종료하지 않는다.
