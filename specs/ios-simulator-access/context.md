# 진행 기록

2026-12-28 · happy / ff775d8f4 기준. 사용자 요청에 따라 계획 → Fable 5.2 high 검토 → 구현과 검증 → Opus 5.6 high 검토 → PR 순서로 진행한다. 원본 작업 트리 보존. 머지·배포·릴리스는 별도다.

## 설계와 검증

Fable 5.2 high의 검토에 따라 프로젝트 환경·설정과 재개 이력에 권한을 넣지 않았다. 새 대화 RPC를 받은 프로세스가 내부 Symbol로 표시하고, 최종 대화 시작 시점에만 일회성 정보를 만든다. Opus 5.6 high 검토 뒤에는 tmux와 직접 실행의 분기 앞으로 이 처리를 옮겼다. 적용할 수 없는 요청에 오류를 반환하고, 별도 쓰기 승인 정책이 있는 호스트는 기능 지원을 알리지 않는다.

실제 Apple Silicon Mac에서 Opus 검토자가 같은 프로필의 대조군과 허용군을 실행했다. 일반 Codex 세션 안에서 중첩한 sandbox-exec는 macOS가 거부하므로 격리 밖의 시험 실행기가 실제 Happy 래퍼로 안쪽 프로세스를 시작했다.

| 허용한 macOS 서비스 | 관측 결과 |
|---|---|
| 없음 | 기기 목록 조회 차단 |
| CoreSimulatorService | 기기 목록 성공, 런타임 0개 |
| 위 서비스와 simdiskimaged | 런타임 4개, 모두 사용 불가. launchd가 SimLaunchHost-arm64 조회 거부 |
| 위 서비스와 해당 아키텍처의 SimLaunchHost | 전체 시험 약 101초 통과. 보호 파일 쓰기 거부 유지 |

홈 디렉터리 쓰기와 범용 실행 서비스는 추가하지 않았다. 시뮬레이터의 임의 코드는 별도 프로세스에서 실행되며 사용자의 다른 Mac 파일이나 런타임에 영향을 줄 수 있다. 신뢰하는 프로젝트에서만 허용한다.

## 수동 수락 시험

macOS에서 Xcode 초기 설정과 iOS 런타임 설치 후 packages/happy-cli에서 `HAPPY_TEST_IOS_SIMULATOR=1 pnpm exec vitest run --project unit src/sandbox/iosSimulator.mac.test.ts`로 실행한다. 전용 기기와 임시 경로를 만들고 기기만 종료한다. 기기 생성·부팅·spawn, clang 앱 빌드, 설치·실행, 위치 권한·좌표, URL·상태 표시줄, PNG 캡처를 확인했다. Intel, 별도 GUI 자동화, Xcode 프로젝트 전체 빌드와 배포된 Desktop 연결은 별도 수락 대상이다.
