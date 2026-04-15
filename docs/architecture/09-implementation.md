> **Navigation**: [Index](00-index.md) | [Overview](01-overview.md) | [Runtime](02-runtime-orchestrator.md) | [Agents](03-agent-system.md) | [LLM](04-llm-backend.md) | [Database](05-database.md) | [API](06-api.md) | [Frontend](07-frontend-engine.md) | [Ops](08-operations.md) | **Impl**

## 구현 단계

> **Phase 의존 관계**: Phase 1~2는 순차 필수. Phase 3~5는 Phase 2 완료 후 부분 병렬 가능 (예: Phase 3 LLM 라우팅 + Phase 4 팀 시스템을 동시 진행 가능, 단 Phase 5 파이프라인은 Phase 3+4 완료 후 시작). Phase 6은 Phase 2+3 완료 후 독립 진행 가능. Phase 7은 모든 Phase 완료 후.

### Phase 1: 기반 구축

- **인프라 셋업**: `docker-compose.yml` 구성 (PostgreSQL + Redis + LiteLLM Proxy), `litellm_config.yaml` 작성, `redis.conf` 작성
- **환경 설정**: `.env.example` 작성, 환경변수 Zod 검증 로직 (`packages/server/src/lib/env.ts`)
- **DB 스키마 생성**: Drizzle ORM 스키마 정의 (`packages/server/src/db/schema.ts` — source of truth) + `drizzle-kit generate/migrate`
- **시드 데이터**: Secretary 에이전트, provider_settings, budget_settings, model_pricing, 기본 오피스 레이아웃
- **모노레포 구조**: `packages/` (shared, server, client) + 타입 공유 전략
- **Pino 로깅**: Fastify 내장 로거 설정, PM2 로그 로테이션 (`pm2-logrotate`)
- 2D Office Engine 포크 (`pixel-agents-main`) 및 프로젝트 셋업
- SPA 기본 레이아웃 (Chat Panel + 2D Canvas + Dashboard)
- 로그인 화면 (Access Code 입력 → JWT 발급)
- 데이터 모델 구현 (Agent, Team, Skill, Project, Task, ChatMessage 인터페이스)
- 기본 에이전트 캐릭터 렌더링 및 상태별 애니메이션 (idle/working/meeting/learning/offline)
- 에이전트-캐릭터 1:1 바인딩 시스템
- 채팅 패널 기본 UI (Direct Chat + Auto-Routed Chat 모드 전환)
- **테스트 환경**: Vitest 설정, Playwright 설정, 테스트 유틸리티 (DB 초기화, fixture 등)

→ [01-overview](01-overview.md), [07-frontend](07-frontend-engine.md), [05-database](05-database.md), [08-ops](08-operations.md)

### Phase 2: 런타임 오케스트레이터 + 채팅·프로젝트·작업 코어

- **인증 시스템**: Access Code 기반 로그인 + JWT 발급/검증 + 미들웨어
- **WebSocket 서버**: Fastify WebSocket 플러그인 + 이벤트 발행 인프라 (agent:*, task:*, chat:*, meeting:*) + seq 기반 이벤트 갭 복구
- **BullMQ 큐 셋업**: 6개 큐 생성 (llm-tasks, dlq:llm-tasks, dev-tasks, dev-results, meeting-scheduler, cleanup)
- **Bootstrap API**: `GET /api/system/bootstrap` — 앱 초기 로드 일괄 데이터
- **기본 예산 제어**: 일일 예산 검증 (Redis 원자적 pre-debit), 경고/차단 임계값, 예산 TOCTOU 방지 — 큐 시스템이 예산을 확인해야 작업 실행 가능
- **비용 추적**: llm_call_logs 기록, 예산 설정 API (GET/PATCH /api/budget)
- 채팅 시스템 (Direct Agent Chat, Auto-Routed Chat 모드)
- 비서 에이전트 (채팅 라우터) — Secretary LLM 호출 + 알고리즘 스코어링 2단계 자동 배정
- 에이전트 매처 로직 (역할, 스킬 숙련도, 가용성 기준)
- 프로젝트 관리 (CRUD, 라이프사이클, 프로젝트별 채팅 스코프, 상태 전환 규칙)
- 작업 시스템 (생성/배정/진행/리뷰/완료 흐름, 작업 이력, 상태 전환 보호)
- 작업 실행 엔진 (LLM API 연동, 재시도/타임아웃)
- 에이전트 상태 ↔ 2D 캔버스 동기화 (상태 변화 → 캐릭터 애니메이션)
- 워크스페이스 실시간 동기화 (Chat ↔ Canvas ↔ Dashboard 이벤트 연동)
- 에이전트 관리 대시보드 (카드 뷰, 상태 도트, 작업 진행률)
- 설정 페이지 기본 UI (프로바이더 상태 확인, 예산 설정)
- 결과/이력 저장소
- **유닛 테스트** (필수 커버리지 80%+):
  - LLM 큐잉: 우선순위 큐 순서, 프리엠션 동작, DLQ 이동 조건
  - 재시도: 지수 백오프 간격, 재시도 가능/불가 에러 분류, max-turns 도달 처리
  - 예산: Redis pre-debit 원자성, 경고/차단 임계값, 예산 리셋
  - 에이전트 매처: 스코어링 공식, 동점 처리, 가용성 필터, 키워드 폴백
  - 작업 상태 전환: 허용/금지 전환 매트릭스, 트랜잭션 원자성, 서브태스크 깊이 제한
  - 교착 감지: DFS 사이클 감지, MAX_DEPTH/TIMEOUT 경계값, 의존 대상 failed 감지
  - 스킬 성장: proficiency 계산, 레벨업 조건, floor() 경계값
- **통합 테스트**: API 엔드포인트 (Fastify inject), DB 쿼리 (Drizzle)

→ [02-runtime](02-runtime-orchestrator.md), [06-api](06-api.md), [04-llm](04-llm-backend.md)

### Phase 3: Multi-LLM 라우팅

- LiteLLM Proxy 통합 (Claude, GPT, Gemini)
- 에이전트 역할 기반 자동 모델 선택
- Ollama 통합 (로컬/무료 작업)
- 프롬프트 캐싱 구현
- Rate Limiting 대응 (슬라이딩 윈도우, 프로바이더별 RPM/TPM)
- 프로바이더 연결 상태 관리 + 설정 페이지 (프로바이더 테스트, 모델 단가 관리)
- **테스트**: 프로바이더 연결/폴백, Rate Limiting 슬라이딩 윈도우, 모델 라우팅 규칙 유닛 테스트

→ [04-llm](04-llm-backend.md)

### Phase 4: 에이전트 협업 & 팀

- 팀 생성/해산, 멤버 추가/제거, 자동 구성(Auto-Form)
- 팀 리드 에이전트의 작업 분배 로직
- 미팅 시스템 (Peer Review, Brainstorm, Stand-up, Retrospective)
- 미팅 스케줄링 (BullMQ cron), transcript 관리, 토큰 관리
- 미팅 2D 시각화 (회의실 이동, 테이블 앉기, 복귀 애니메이션)
- 미팅 결과 → 채팅 게시 + 작업 이력 기록
- 오피스 레이아웃 에디터 모드 (PATCH /api/system/office-layout) — Phase 2+
- 오피스 레이아웃 JSON 버전 마이그레이션 로직
- **테스트**: 팀 구성/해산, 미팅 라운드 진행, 리더 승계 로직, 레이아웃 버전 마이그레이션 유닛 테스트

→ [03-agents](03-agent-system.md)

### Phase 5: 에이전트 학습 & 파이프라인

- 스킬 숙련도 시스템 (Beginner → Expert, proficiency 0-100)
- 학습 트리거 (작업 완료, 미팅, 피드백, 에러 복구)
- 레벨별 자율 행동 범위 적용
- 캐릭터 시각적 업그레이드 (마일스톤 달성 시)
- 신규 프로젝트 파이프라인 9단계 (아이디어 → 런칭)
- 출시 후 서비스 업데이트 워크플로우
- 실시간 메트릭 (Throughput, Quality, Response Time, Error Rate)
- 모니터링 뷰 (Overview, Individual, Comparison, Alerts)
- **테스트**: 스킬 성장 계산, 레벨업 조건, 파이프라인 단계 전환, routine task 판정 유닛 테스트

→ [03-agents](03-agent-system.md), [02-runtime](02-runtime-orchestrator.md)

### Phase 6: 개발 오케스트레이터

- TODO 파서 → 의존성 해결이 포함된 작업 큐
- Codemap 생성기 (`scripts/codemap.ts`)
- CLI 디스패처 (Claude Code CLI `claude -p` + AGENT.md/Hooks 설정)
- 런타임 ↔ 개발 오케스트레이터 연동 (BullMQ `dev-tasks`/`dev-results` 큐)
- 결과 검증 게이트 (빌드/린트/타입체크/테스트)
- 진행률 보고 (Redis Pub/Sub `dev-progress`)
- dev-progress Redis Pub/Sub → WebSocket(task:progress) 전달 파이프라인
- **테스트**: TODO 파싱, 의존성 해결, CLI 디스패치 mock, 검증 게이트 통합 테스트

→ [04-llm](04-llm-backend.md), [02-runtime](02-runtime-orchestrator.md)

### Phase 7: 비용 최적화 & 운영 안정화

- 비용 최적화: Haiku 우선 라우팅, Ollama 확대, 유휴 시간 차단
- 에이전트별/모델별 비용 대시보드, 월간 비용 리포트
- 작업 성공/실패 분석, 모델 성능 비교
- **배치 작업**: llm_call_logs 10일 자동 삭제, daily_usage_summary 집계 생성, 소프트 딜리트 30일 하드 딜리트, task_events 90일 아카이빙, 고아 파일 정리 (BullMQ `cleanup` 큐, 매일 02:00~04:00 실행)
- **백업 자동화**: pg_dump 일일 백업 (cron), 7일 보관, VACUUM 스케줄
- **재해 복구 검증**: 데이터 정합성 확인 로직 (에이전트↔작업 양방향 검증, 예산 Redis↔DB 동기화)
- **Graceful Shutdown**: SIGTERM 처리, WebSocket 정리, BullMQ Worker 종료
- **E2E 테스트**: 핵심 사용자 흐름 (로그인 → 에이전트 생성 → 채팅 → 작업 완료)

→ [04-llm](04-llm-backend.md), [08-ops](08-operations.md)

---

## 요약

**아키텍처**: 3계층 — 프레젠테이션 (React + PixiJS) + 애플리케이션 (Fastify + WebSocket + BullMQ) + 데이터 (PostgreSQL + Redis) + 개발 파이프라인

**핵심 원칙**:

1. 채팅 → 비서 → 에이전트 매칭 → 작업 실행 → 2D 시각화의 완전한 자율 루프
2. 프로젝트 중심 조직 — 채팅·작업·파일이 프로젝트 단위로 스코핑
3. 에이전트 역할별 최적 LLM 자동 라우팅 (Haiku/Sonnet/Opus/GPT/Gemini/Ollama)
4. API Key (BYOK)로 구독 사용 제한을 제거, 24/7 자율 운영
5. 에이전트가 경험을 통해 학습·성장하며, 팀으로 협업·미팅 수행
6. Chat ↔ Canvas ↔ Dashboard 실시간 동기화
7. 전체 코드베이스가 아닌 정밀한 컨텍스트만 주입
8. 모든 것을 자동으로 검증 (테스트, 린트, 타입체크)
9. CLI가 이미 제공하는 것을 다시 만들지 않는다

**기대 결과**:

- 비용: 개발 $45-120/월 + 런타임 $140-200/월 (최적화 후)
  - 산출 근거: 개발 일 30건 × 프롬프트 캐싱 50% 할인 기준 ([04-llm](04-llm-backend.md#비용-분석) 참조)
  - 런타임: 일일 ~$15.50 × 30일 = ~$465 → 최적화 4단계 적용 후 ~$140-200 ([04-llm](04-llm-backend.md#런타임-비용-최적화-후) 참조)
- 가용성: 24/7 (사용 제한 없음)
- 시각화: 모든 에이전트 활동이 2D 픽셀아트 오피스에 실시간 반영
- 품질: AGENT.md + 검증 게이트를 통한 일관된 품질
- 유연성: 모든 LLM의 강점을 에이전트 역할에 맞게 활용
