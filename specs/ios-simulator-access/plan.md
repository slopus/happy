# Happy 구현 계획
[요구사항](spec.md) · Desktop의 같은 이름 명세와 함께 검토한다.

## Fable 5.2 high 검토 후 확정한 변경 (아래 초안보다 우선)

- 일반 환경과 저장 설정은 권한의 근거로 쓰지 않는다. 지원 여부를 데몬 상태로 알리고 암호화된 새 대화 RPC의 별도 iosSimulatorAccess 필드와 대상 Mac·프로젝트를 확인한다. Happy는 한 번 쓰는 시작 정보로만 Codex에 전달한다. 자식, 자동화, 채널, 조직 위임, 재개·복구·포크, 체크포인트·강제 격리는 대상이 아니다. 실행 중인 대화는 종료해야 한다.
- macOS CoreSimulator 서비스 조회부터 시험한다. 홈 쓰기는 필수로 확인된 경로만 검토한다. 시뮬레이터 내부 실행은 별도 신뢰 경계임을 고지한다. Xcode 선택은 명시값을 보존하고 기본 도구가 준비된 경우만 보완한다.
- Happy 배포 후 Desktop 적용. CLI가 지원을 알리지 않으면 새 허용 불가. 호스트 프로필과 기기 동작은 별도로 기록한다.

## 초안

1. 기존 Desktop→Happy의 예약 환경 HAPPY_PROJECT_SANDBOX_CONFIG에 선택적 allowIosSimulator boolean 하나를 추가한다. 일반 환경, 저장소 설정, 이름·경로 입력으로는 활성화하지 않는다. sandbox.enabled, macOS, owner-choice, workspace, networkMode allowed와 deniedDomains 없음, 명시적 true를 모두 확인한다. 공유·강제·체크포인트 보호를 넓히지 않는다.
2. 기존 sandbox/config.ts, manager.ts, electronSeatbelt.ts 경로에서 동일한 결정으로 사용자 홈의 CoreSimulator 데이터·로그 쓰기와 com.apple.CoreSimulator.CoreSimulatorService 조회만 우선 추가한다. 실제 프로필 시험에서 필요한 항목만 더한다. 임의 Mach 와일드카드와 전역 홈 허용, Xcode 전역 변경 금지. 초기화 실패·해제 시 상태가 남지 않게 한다. 명시적 DEVELOPER_DIR 우선.
3. 규칙을 끈 대조군, 오염된 값, 권한 해제, 네트워크·격리 정책, Darwin 외 환경을 테스트한다. Mac 실제 sandbox-runtime으로 생성한 프로필에서 simctl list/create/boot/bootstatus/install/launch/screenshot/shutdown을 확인한다. 이때 전용 기기만 쓰고 공유 기기나 데이터를 변경하지 않는다. 삭제는 하지 않는다. 전체 Xcode 빌드 의존성 설치는 별개다.
4. 기존 보안 설정과 대화 시작 방식을 유지한다. 협업·재개·자식 경로에서 권한이 다른 사용자·PC에 전달되지 않는지 검사한다. 시뮬레이터 전체와 내부 데이터에 접근할 수 있는 강한 권한이다. 철회 시 기존 세션은 종료해야 한다. 롤백은 설정 해제 후 새 대화로 한다. 변경된 Happy CLI 배포가 별도로 필요하다.
