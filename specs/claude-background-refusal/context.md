## 재개 시 형식 전환과 거부 진단

- Desktop의 resolveSessionPromptCapability에 재개 중인 Claude 세션을 주고 조회를 지연시켰다. 1.5초 시간 제한 뒤 지원 정보가 도착하면 sessionPromptForSend 결과는 첫 전송에서 undefined, 다음 전송에서 v1이다. 즉시 조회되면 두 번 모두 v1이다.
- happy-cli-v1.1.10-aplus.505와 .506 각각에서 backgroundAcrossTurns의 live shell 4개 사례를 실행했다. SDK를 대역으로 두고 같은 본문에 해시만 뒤늦게 설정하면 둘 다 거부한다. .506의 #1583은 데몬이 생성하는 세션의 초기 메타데이터를 바꾼다. 기존 세션에서 조회가 늦을 때의 거부 조건은 남아 있다.
- 실제 사건의 두 입력 형식은 미확인이다. 새 진단은 CLI 디버그 로그의 background shell refused input에서 형식, 해시 변경 여부, 마스터 설정, 변경된 블록 키와 기존 문단 길이·블록 토큰 요약을 확인한다. 원문과 세션 해시 값은 기록하지 않는다.
- 진단 테스트 4건이 구현 전 실패했다. 구현 후 CLI 관련 6개 파일 116건과 Desktop sessionPrompt 23건, CLI tsc --noEmit 통과. CLI는 별도 Vitest 설정으로 단위 테스트만 실행했다. 실제 사용자 머신 및 라이브 모델은 사용하지 않았다.
