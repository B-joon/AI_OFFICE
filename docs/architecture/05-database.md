> **Navigation**: [Index](00-index.md) | [Overview](01-overview.md) | [Runtime](02-runtime-orchestrator.md) | [Agents](03-agent-system.md) | [LLM](04-llm-backend.md) | **Database** | [API](06-api.md) | [Frontend](07-frontend-engine.md) | [Ops](08-operations.md) | [Impl](09-implementation.md)

## 데이터베이스 설계

> **Source of Truth**: Drizzle ORM 스키마 (`packages/server/src/db/schema.ts`)가 실제 구현의 source of truth.
> 아래 SQL은 설계 참조용이며, Drizzle Kit이 이 설계를 기반으로 마이그레이션을 자동 생성합니다.

### 스키마 개요

#### agents 테이블

```sql
CREATE TABLE agents (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          VARCHAR(100) NOT NULL,
  role          VARCHAR(50) NOT NULL DEFAULT 'custom',
                -- 'secretary' | 'developer' | 'designer' | 'planner' | 'reviewer' | 'researcher' | 'custom'
  personality   TEXT,                -- 에이전트 성격/행동 스타일 시스템 프롬프트
  character_config JSONB NOT NULL,   -- { spriteId, colorPalette, deskId, accessories }
  status        VARCHAR(20) NOT NULL DEFAULT 'idle',
                -- 'idle' | 'working' | 'meeting' | 'learning' | 'offline'
  team_id       UUID REFERENCES teams(id) ON DELETE SET NULL,
                -- 에이전트는 동시에 1개 팀에만 소속 가능 (설계 의도: 팀 내 전담 집중)
                -- 다른 프로젝트에 참여하려면 기존 팀에서 제거 후 새 팀에 배정
                -- team_id가 NULL인 에이전트는 어느 팀에든 배정 가능 (Auto-Form 우선 대상)
  current_task_id UUID,              -- 현재 수행 중인 작업 (FK는 앱 레벨 관리, 순환 참조 방지)
                                    -- 고아 참조 방지: 작업 삭제 시 해당 작업을 참조하는 에이전트의 current_task_id를 NULL로 갱신 (서비스 레이어)
                                    -- tasks.assigned_agent_id와 양방향 동기화:
                                    --   작업 배정 트랜잭션: agents.current_task_id = task.id + tasks.assigned_agent_id = agent.id (원자적)
                                    --   작업 완료 트랜잭션: agents.current_task_id = NULL + agents.status = 'idle' (원자적)
                                    --   서버 시작 시 정합성 검증 (재해 복구 절차 참조)
  llm_model     VARCHAR(100),        -- 기본 배정 모델 (NULL이면 역할 기반 자동 선택)
                                    -- 우선순위: llm_model 값이 있으면 무조건 사용, NULL이면 역할 기반 자동 선택
                                    -- 자동 선택 로직은 04-llm-backend.md '에이전트 역할 기반 모델 선택' 참조
  is_deleting   BOOLEAN NOT NULL DEFAULT false,  -- 삭제 진행 중 플래그 (working/meeting 상태에서 삭제 요청 시 true)
                                                 -- true인 에이전트는 신규 작업 배정 차단 (매칭 스코어링 시 제외)
                                                 -- 삭제 완료 시 DELETE (플래그 리셋 불필요)
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  -- updated_at 자동 갱신: Drizzle ORM의 .$onUpdateFn(() => new Date()) 사용
  -- DB 트리거 불필요 (ORM 레벨에서 처리), 모든 테이블의 updated_at에 동일 적용
);
-- Secretary 유일성 제약 (DB 레벨 보장)
CREATE INDEX idx_agents_team ON agents(team_id);
-- deskId 유니크: 앱 레벨 SELECT FOR UPDATE로 보호 (JSONB 내부 필드이므로 DB 제약 불가)
CREATE UNIQUE INDEX idx_agents_secretary_unique ON agents(role) WHERE role = 'secretary';
-- partial unique index: role='secretary'인 행이 2개 이상 삽입되면 DB 에러
-- 앱 레벨 검증(VALIDATION_ERROR)이 1차 방어, 이 인덱스가 2차 방어 (동시 요청 보호)
--
-- Secretary 생성 시 레이스 컨디션 방지 (단일 사용자 시스템이지만 다중 탭/API 동시 요청 가능):
--   1차 방어: 앱 레벨에서 SELECT ... FOR UPDATE로 기존 secretary 존재 여부 확인
--     → BEGIN; SELECT id FROM agents WHERE role = 'secretary' FOR UPDATE; (결과 있으면 에러 반환)
--     → INSERT INTO agents (role, ...) VALUES ('secretary', ...); COMMIT;
--   2차 방어: idx_agents_secretary_unique partial unique index (1차 방어 우회 시 DB 레벨 보장)
--   단일 사용자 시스템에서 레이스 컨디션 확률은 극히 낮지만, 다중 탭에서 동시 생성 요청 시
--   데이터 무결성 보장을 위해 SELECT FOR UPDATE 패턴을 적용합니다.
```

**character_config JSONB Zod 검증 스키마** (서비스 레이어에서 적용):

```typescript
const CharacterConfigSchema = z.object({
  spriteId: z.string(),                    // 스프라이트시트 ID
  colorPalette: z.string(),                // HSV 팔레트 스왑 키
  deskId: z.string(),                      // 오피스 레이아웃 좌석 ID (예: "desk-3")
  accessories: z.array(z.string()).default([]),  // 레벨별 악세서리 목록
});
// POST /api/agents, PATCH /api/agents/:id 요청 시 Zod 검증 적용
// deskId 유니크 검증: SELECT ... FOR UPDATE로 빈 좌석 확인 (JSONB 필드이므로 DB 유니크 제약 불가)
```

→ [에이전트 데이터 모델](03-agent-system.md#에이전트-데이터-모델)

#### projects 테이블

```sql
CREATE TABLE projects (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          VARCHAR(200) NOT NULL,
  description   TEXT NOT NULL,
  status        VARCHAR(20) NOT NULL DEFAULT 'planning',
                -- 'planning' | 'active' | 'paused' | 'completed'
  pipeline_step INT DEFAULT NULL CHECK (pipeline_step BETWEEN 1 AND 9),
                -- 현재 파이프라인 단계 (1~9), NULL이면 파이프라인 미사용 프로젝트
                -- 1=아이디어, 2=시장조사, 3=기획, 4=MVP, 5=Alpha, 6=Beta, 7=마케팅, 8=런칭, 9=운영
  pipeline_step_status VARCHAR(20) DEFAULT NULL,
                -- 'in_progress' | 'pending_approval' | 'revision_requested' | 'approved'
                -- APPROVAL_GATE 단계에서 사용자 승인 대기 상태 추적
  revision_count INT NOT NULL DEFAULT 0,  -- 파이프라인 revision 누적 횟수 (단계적 알림 기준: 5회/10회/15회+)
                                          -- pipelineStepStatus가 'revision_requested'로 전환될 때마다 +1
                                          -- 단계 전환(approved → 다음 단계) 시에도 리셋하지 않음 (프로젝트 전체 누적)
  deleted_at    TIMESTAMPTZ DEFAULT NULL,  -- 소프트 딜리트 (NULL=활성, 값 있으면 삭제됨)
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_projects_active ON projects(status) WHERE deleted_at IS NULL;
```

#### tasks 테이블

```sql
CREATE TABLE tasks (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title           VARCHAR(500) NOT NULL,
  description     TEXT,
  status          VARCHAR(20) NOT NULL DEFAULT 'pending',
                  -- 'pending' | 'assigned' | 'in_progress' | 'review' | 'completed' | 'failed'
  assigned_agent_id UUID REFERENCES agents(id) ON DELETE SET NULL,
  created_by      VARCHAR(10) NOT NULL DEFAULT 'user',  -- 'user' | 'agent'
  parent_task_id  UUID REFERENCES tasks(id) ON DELETE CASCADE,  -- 서브태스크 관계
  depth           INT NOT NULL DEFAULT 0 CHECK (depth BETWEEN 0 AND 3),  -- 서브태스크 깊이 (0=루트, 최대 3)
  priority        INT NOT NULL DEFAULT 3 CHECK (priority BETWEEN 1 AND 4),
                  -- 1=사용자 직접 요청, 2=사용자 트리거, 3=에이전트 자동, 4=백그라운드
                  -- BullMQ 큐 우선순위와 1:1 매핑 (숫자가 낮을수록 먼저 실행):
                  --   ┌──────────┬──────────────┬──────────────────────────────────────┐
                  --   │ DB 값    │ BullMQ 우선순위 │ 실행 순서 설명                        │
                  --   ├──────────┼──────────────┼──────────────────────────────────────┤
                  --   │ 1        │ 1 (최우선)     │ 큐에 대기 중인 모든 작업보다 먼저 실행    │
                  --   │ 2        │ 2             │ priority=1 작업 다음으로 실행           │
                  --   │ 3        │ 3 (기본)       │ 일반 실행 순서 (FIFO within priority)  │
                  --   │ 4        │ 4 (최저)       │ 다른 모든 작업이 완료된 후 실행          │
                  --   └──────────┴──────────────┴──────────────────────────────────────┘
                  --   동일 우선순위 내에서는 created_at ASC (FIFO) 순서로 실행
                  -- 자동 결정 규칙:
                  --   1: 사용자 채팅 메시지의 직접 응답 (큐 등록 시 오버라이드)
                  --   2: created_by='user' (사용자가 명시적으로 생성한 작업)
                  --   3: created_by='agent' (에이전트가 서브태스크/자율 생성)
                  --   4: 시스템 자동 생성 — Retrospective 미팅 액션아이템, 스킬 통계 재계산,
                  --      프로젝트 완료 후 아카이빙 작업, 에러 로그 분석 등 비긴급 배치 작업
                  --      (서비스 레이어에서 systemGenerated=true 플래그로 4 부여)
  started_at      TIMESTAMPTZ,                          -- in_progress 전환 시각 (작업 시작 시각 기록용)
  pipeline_step   INT,                                  -- 파이프라인 단계 (1~9, NULL이면 비파이프라인 작업)
  complexity      VARCHAR(10) DEFAULT 'simple',         -- 'simple' | 'complex' (타임아웃 결정)
  result          JSONB,                                -- 작업 결과물
  metadata        JSONB,                                -- 작업 부가 메타데이터
                                                        -- 에이전트 삭제 시 컨텍스트 보존: { previousAgent: { agentId, agentName, lastLlmResponse, partialResult, taskProgress } }
                                                        -- 재배정 에이전트의 시스템 프롬프트에 previousAgent 컨텍스트 주입하여 이어서 작업 가능
  error_count     INT NOT NULL DEFAULT 0,               -- 연속 실패 횟수
  last_error      TEXT,                                 -- 마지막 에러 메시지
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at    TIMESTAMPTZ
);
CREATE INDEX idx_tasks_project ON tasks(project_id);
CREATE INDEX idx_tasks_parent ON tasks(parent_task_id);
CREATE INDEX idx_tasks_agent ON tasks(assigned_agent_id);
CREATE INDEX idx_tasks_status ON tasks(status) WHERE status IN ('pending', 'assigned', 'in_progress');
CREATE INDEX idx_tasks_priority ON tasks(priority, created_at) WHERE status = 'pending';
CREATE INDEX idx_tasks_pipeline ON tasks(pipeline_step) WHERE pipeline_step IS NOT NULL;
-- 파이프라인 단계별 작업 조회: 특정 Step의 모든 작업 상태 확인, 단계 전환 조건 검사
-- 에이전트 매칭, 큐 스캔, 프로젝트 일시정지 시 활성 작업 조회에 사용
-- priority 인덱스: 큐 스캔 시 우선순위 → 생성시간 순 조회 최적화
```

#### task_dependencies 테이블

작업 간 실행 순서 의존성. `parent_task_id`는 계층(서브태스크), 이 테이블은 순서(선후) 관계.

```sql
CREATE TABLE task_dependencies (
  task_id       UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  depends_on_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, depends_on_id),
  CHECK (task_id != depends_on_id)  -- 자기 자신 의존 방지
);
CREATE INDEX idx_task_deps_depends ON task_dependencies(depends_on_id);
```

- 작업 생성 시 의존 그래프에 **사이클 검사** 수행 (DFS) → 사이클 발견 시 생성 거부
- 의존 대상이 `completed`가 아닌 한 해당 작업은 `pending` 상태 유지
- 의존 대상이 `failed` 상태가 되면 대기 중인 작업에 알림 → 사용자 판단 요청

#### chat_messages 테이블

```sql
CREATE TABLE chat_messages (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  agent_id      UUID REFERENCES agents(id) ON DELETE SET NULL,  -- NULL이면 사용자 또는 시스템 메시지 (sender_type으로 구분)
  sender_type   VARCHAR(10) NOT NULL,  -- 'user' | 'agent' | 'system'
                -- system 메시지 생성 시점:
                --   자동 라우팅 결과 ("Developer Kim에게 전달합니다")
                --   에이전트 offline 안내 ("에이전트가 오프라인 상태입니다")
                --   프로젝트 일시정지/재개 안내
                --   예산 경고/초과 알림
                --   파이프라인 단계 전환 알림
                -- UI 표시: 별도 스타일 (회색 배경, 센터 정렬, 아이콘 포함)
  channel       VARCHAR(10) NOT NULL DEFAULT 'general',
                -- 'general' | 'direct'
                -- general: 프로젝트 전체 채팅 (모든 에이전트 참여 가능)
                -- direct: 특정 에이전트와의 1:1 대화
  target_agent_id UUID REFERENCES agents(id) ON DELETE SET NULL,
                -- channel='direct'일 때 대화 상대 에이전트 ID
                -- channel='general'이면 NULL
                -- ON DELETE SET NULL 동작: 대상 에이전트 삭제 시 target_agent_id가 NULL이 됨
                -- 프론트엔드 표시 처리:
                --   target_agent_id=NULL + channel='direct' → "[삭제된 에이전트]와의 대화" 라벨 표시
                --   해당 채팅방은 읽기 전용 (새 메시지 전송 불가)
                --   채팅 목록에서 회색 처리 + "에이전트가 삭제되었습니다" 안내 문구 표시
  content       TEXT NOT NULL,
  metadata      JSONB,                 -- { routedFrom, taskId, meetingId 등 부가 정보 }
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_chat_project ON chat_messages(project_id, created_at);
CREATE INDEX idx_chat_direct ON chat_messages(project_id, target_agent_id, created_at)
  WHERE channel = 'direct';
-- 전문 검색 인덱스 (GET /api/chat/:projectId/search)
-- Phase 1: ILIKE 검색 (아래 trigram 인덱스 사용)
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX idx_chat_search ON chat_messages USING gin (content gin_trgm_ops);
-- Phase 2+: to_tsvector 기반 전문 검색으로 전환 시 아래 인덱스 교체
-- CREATE INDEX idx_chat_fts ON chat_messages USING gin (to_tsvector('simple', content));
```

#### teams 테이블

```sql
CREATE TABLE teams (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            VARCHAR(200) NOT NULL,
  project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  lead_agent_id   UUID REFERENCES agents(id) ON DELETE SET NULL,
  status          VARCHAR(20) NOT NULL DEFAULT 'active',
                  -- 'active' | 'leaderless'
                  -- 리드 삭제/오프라인 + 승격 가능 멤버 없음 → 'leaderless' 자동 전환 + 사용자 알림
                  -- 새 리드 배정 시 → 'active' 복귀
  meeting_schedule JSONB,  -- { standUp: { enabled, cron, maxRounds }, retrospective: { ... } }
  succession_depth INT NOT NULL DEFAULT 0,  -- 리드 자동 승계 체인 깊이 카운터 (최대 3)
                                            -- 리드 삭제/오프라인 시 자동 승격할 때마다 +1
                                            -- 사용자가 수동으로 리드 배정 시 0으로 리셋
                                            -- 3 도달 시 자동 승계 중단 → 'leaderless' 상태 + 사용자 알림
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_teams_project_id ON teams(project_id);
CREATE INDEX idx_teams_lead_agent_id ON teams(lead_agent_id);
```

#### skills 테이블 (에이전트 스킬 + 성장 통계 통합)

```sql
CREATE TABLE skills (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id        UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  skill_type      VARCHAR(50) NOT NULL,  -- 'coding' | 'documentation' | 'research' | 'review' | 'design' | 'planning' | 'routing' | 'communication' | 'team_coordination' | custom string
  level           VARCHAR(20) NOT NULL DEFAULT 'beginner',
                  -- 'beginner' | 'intermediate' | 'advanced' | 'expert'
  proficiency     INT NOT NULL DEFAULT 0 CHECK (proficiency BETWEEN 0 AND 100),  -- 0-100 세부 숙련도
  total_tasks     INT NOT NULL DEFAULT 0,   -- 해당 스킬 관련 총 작업 수
  approved_tasks  INT NOT NULL DEFAULT 0,   -- 승인된 작업 수
  rejected_tasks  INT NOT NULL DEFAULT 0,   -- 거절된 작업 수
  level_up_at     TIMESTAMPTZ,              -- 마지막 레벨업 시각
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(agent_id, skill_type)
);
CREATE INDEX idx_skills_agent_id ON skills(agent_id);
```

- 스킬 정의 + 성장 통계를 단일 테이블로 관리 (이전 `agent_skill_stats` 역할 통합)
- `level`은 `total_tasks` + `approved_tasks` 기반으로 레벨업 조건 충족 시 자동 갱신

#### meetings 테이블

```sql
CREATE TABLE meetings (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type            VARCHAR(20) NOT NULL,
                  -- 'stand_up' | 'peer_review' | 'brainstorm' | 'retrospective'
  project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  team_id         UUID REFERENCES teams(id) ON DELETE SET NULL,
                  -- 팀 소속 미팅 (Stand-up, Retrospective 등), 비팀 미팅(ad-hoc Peer Review 등)은 NULL
  facilitator_id  UUID REFERENCES agents(id) ON DELETE SET NULL,
                  -- 에이전트 삭제 시 NULL (미팅 기록은 보존, facilitator 정보만 유실)
  room_id         VARCHAR(20),              -- 배정된 회의실 ID (office-layout.json의 meetingRoom.id 참조)
  agenda          TEXT NOT NULL,
  status          VARCHAR(20) NOT NULL DEFAULT 'scheduled',
                  -- 'scheduled' | 'in_progress' | 'completed' | 'cancelled'
  scheduled_at    TIMESTAMPTZ,            -- 예약 미팅 시작 시각 (BullMQ cron 트리거 시 비교 대상)
                                          -- NULL이면 즉시 시작 (수동 트리거 미팅)
                                          -- cron 미팅: meeting_schedule에서 계산된 다음 실행 시각
  max_rounds      INT NOT NULL DEFAULT 4 CHECK (max_rounds >= 1),
  actual_rounds   INT NOT NULL DEFAULT 0,
  summary         TEXT,               -- 팀장이 마무리 라운드에서 생성한 전체 요약
  summary_model   VARCHAR(100),                         -- 미팅 요약 모델 오버라이드 (NULL이면 기본 모델 사용)
  decisions       JSONB,              -- ["합의된 결정사항 1", ...]
  action_items    JSONB,              -- [{ assignee, task, deadline }, ...]
  token_usage     JSONB,              -- { input, output, cost }
  started_at      TIMESTAMPTZ,
  ended_at        TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE meeting_participants (
  meeting_id    UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  agent_id      UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  PRIMARY KEY (meeting_id, agent_id)
);

CREATE TABLE meeting_transcripts (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id    UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  agent_id      UUID REFERENCES agents(id) ON DELETE SET NULL,
                -- 에이전트 삭제 시 NULL (발언 기록은 보존)
  round         INT NOT NULL CHECK (round >= 1),
  content       TEXT NOT NULL,
  reply_to      UUID REFERENCES meeting_transcripts(id),  -- 누구의 발언에 반응했는지
  utterance_type VARCHAR(20) NOT NULL,
                -- 'agree' | 'disagree' | 'supplement' | 'question' | 'propose' | 'summarize'
  token_count   INT,                            -- 발언 토큰 수 (tiktoken 근사치)
                -- 누적 합산으로 컨텍스트 윈도우 임계값 판단에 사용
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_transcript_meeting ON meeting_transcripts(meeting_id, round);

-- meetings 인덱스
CREATE INDEX idx_meetings_project ON meetings(project_id, status);
-- bootstrap API activeMeetings 조회: WHERE project_id = ? AND status = 'in_progress'
CREATE INDEX idx_meetings_room ON meetings(room_id, status) WHERE status IN ('scheduled', 'in_progress');
-- 회의실 배정 시 사용 중인 회의실 조회: WHERE room_id = ? AND status IN ('scheduled', 'in_progress')
CREATE INDEX idx_meetings_team ON meetings(team_id) WHERE team_id IS NOT NULL;
-- 팀별 미팅 조회, 팀 해산 시 관련 미팅 탐색
```

#### ~~agent_skill_stats 테이블~~ → skills 테이블에 통합됨

> 성장 통계(`total_tasks`, `approved_tasks`, `rejected_tasks`, `level_up_at`)가 `skills` 테이블에 통합되었습니다.

#### llm_call_logs 테이블

```sql
CREATE TABLE llm_call_logs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id      UUID REFERENCES agents(id) ON DELETE SET NULL,
  task_id       UUID REFERENCES tasks(id) ON DELETE SET NULL,
  model         VARCHAR(100) NOT NULL,
  provider      VARCHAR(50) NOT NULL,   -- 'anthropic' | 'openai' | 'google' | 'ollama'
  scope         VARCHAR(10) NOT NULL DEFAULT 'runtime',
                -- 'runtime' | 'dev'
                -- budget_settings.scope='runtime'/'dev' 분리 관리 시 비용 집계에 사용
  tokens_input  INT NOT NULL DEFAULT 0,
  tokens_output INT NOT NULL DEFAULT 0,
  cost_usd      NUMERIC(10, 6) NOT NULL DEFAULT 0,
  latency_ms    INT,
  status_code   INT,
  prompt        TEXT,                    -- 요청 본문 (10,000자 초과 시 앞부분만 저장 + "[truncated]" 표시)
  response      TEXT,                    -- 응답 본문 (10,000자 초과 시 앞부분만 저장 + "[truncated]" 표시)
                                         -- 전체 본문이 필요한 디버깅 시 별도 로그 파일 참조
  error_message TEXT,                    -- 에러 시 메시지
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_llm_logs_created ON llm_call_logs(created_at);
CREATE INDEX idx_llm_logs_agent ON llm_call_logs(agent_id);
CREATE INDEX idx_llm_logs_task ON llm_call_logs(task_id);
-- 작업별 비용 분석 (GET /api/llm/usage), 위임 시 이전 에러 컨텍스트 조회에 사용
-- 10일 후 자동 삭제: BullMQ cleanup 큐로 실행 (앱 레벨 배치)
-- > **결정**: 정리 작업은 BullMQ `cleanup` 큐로 실행 (앱 레벨). pg_cron은 사용하지 않음.
-- 월간 리포트 호환: llm_call_logs는 10일 후 삭제되지만, budget 리포트용 일별 집계는
-- 별도의 daily_usage_summary 뷰 또는 서비스 레벨에서 삭제 전 일별 집계를 캐싱하여 보존:
--   - 매일 03:00 삭제 배치 실행 전, 삭제 대상 기간의 일별 집계(모델별, 에이전트별 합산)를
--     budget_settings 또는 별도 Redis 키(usage_summary:{date})에 저장 (TTL 90일)
--   - GET /api/budget/report?period=monthly 응답은 이 집계 데이터 + 최근 10일 llm_call_logs 결합
```

#### daily_usage_summary 테이블

llm_call_logs 10일 삭제 이전에 일별 집계를 보존하여 월간 리포트를 지원하는 테이블.

```sql
CREATE TABLE daily_usage_summary (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  date          DATE NOT NULL,                              -- 집계 대상 날짜
  agent_id      UUID REFERENCES agents(id) ON DELETE SET NULL,  -- 에이전트별 집계 (NULL이면 전체 합산 행)
  model         VARCHAR(100) NOT NULL,                      -- LiteLLM 모델 ID
  provider      VARCHAR(50) NOT NULL,                       -- 프로바이더
  scope         VARCHAR(10) NOT NULL DEFAULT 'runtime',     -- 'runtime' | 'dev'
  total_calls   INT NOT NULL DEFAULT 0,                     -- 호출 횟수
  tokens_input  BIGINT NOT NULL DEFAULT 0,                  -- 총 입력 토큰
  tokens_output BIGINT NOT NULL DEFAULT 0,                  -- 총 출력 토큰
  cost_usd      NUMERIC(10, 4) NOT NULL DEFAULT 0,          -- 총 비용 (USD)
  avg_latency_ms INT,                                       -- 평균 레이턴시
  error_count   INT NOT NULL DEFAULT 0,                     -- 에러 횟수
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- agent_id가 NULL인 전체 합산 행과 에이전트별 행을 각각 유니크 보장
CREATE UNIQUE INDEX idx_daily_usage_agent ON daily_usage_summary(date, agent_id, model, scope) WHERE agent_id IS NOT NULL;
CREATE UNIQUE INDEX idx_daily_usage_total ON daily_usage_summary(date, model, scope) WHERE agent_id IS NULL;
CREATE INDEX idx_daily_usage_date ON daily_usage_summary(date);
-- 생성 시점: 매일 03:00 llm_call_logs 삭제 배치 실행 직전, 삭제 대상 기간의 일별 집계를 INSERT
-- 보관 기간: 90일 (월간 리포트 3개월분 지원), 이후 자동 삭제
-- GET /api/budget/report?period=monthly 응답 = daily_usage_summary + 최근 10일 llm_call_logs 결합
```

#### project_files 테이블

```sql
CREATE TABLE project_files (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  filename      VARCHAR(500) NOT NULL,
  filepath      VARCHAR(1000) NOT NULL,  -- UUID 파일명만 저장 (예: "a1b2c3d4-...-.pdf")
                                        -- 전체 경로는 런타임에 UPLOAD_DIR + filepath로 결합
                                        -- UPLOAD_DIR 변경 시 DB 수정 불필요
  mime_type     VARCHAR(200),
  size_bytes    BIGINT,
  uploaded_by   VARCHAR(10) NOT NULL DEFAULT 'user',  -- 'user' | 'agent'
  metadata      JSONB           DEFAULT '{}'::jsonb,  -- { extractedText?: string, dimensions?: {w,h}, ... }
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_files_project ON project_files(project_id);
```

#### task_events 테이블

```sql
CREATE TABLE task_events (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id       UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  event_type    VARCHAR(30) NOT NULL,
                -- 'created' | 'assigned' | 'started' | 'progress' | 'review_requested'
                -- | 'completed' | 'failed' | 'retried' | 'escalated'
                -- | 'approved' | 'rejected' | 'delegated'
                -- | 'paused' | 'resumed'
                -- | 'level_up'  -- 스킬 레벨업 이벤트 (skillGrowthRate 집계용)
                --
                -- === 이벤트 타입별 트리거 서비스/함수 ===
                -- 'created'          → TaskService.createTask() — 사용자 또는 에이전트가 작업 생성 시
                -- 'assigned'         → TaskQueueService.assignTask() — BullMQ 큐에서 에이전트 매칭 후 배정 시
                -- 'started'          → AgentRuntime.executeTask() — 에이전트가 작업 실행 시작 시
                -- 'progress'         → AgentRuntime.reportProgress() — 에이전트가 진행률 업데이트 시 (0-100)
                -- 'review_requested' → AgentRuntime.requestReview() — 작업 결과 피어 리뷰 요청 시
                -- 'completed'        → AgentRuntime.completeTask() — 에이전트가 작업 정상 완료 시
                -- 'failed'           → AgentRuntime.handleTaskError() — 작업 실행 중 에러 발생 시
                -- 'retried'          → TaskQueueService.retryTask() — 에러 후 작업 재시도 시 (error_count 증가)
                -- 'escalated'        → TaskQueueService.escalateTask() — error_count >= 3 도달로 사용자 에스컬레이션 시
                -- 'approved'         → TaskService.approveTask() — 사용자가 작업 결과 승인(👍) 시
                -- 'rejected'         → TaskService.rejectTask() — 사용자가 작업 결과 거절(👎) 시
                -- 'delegated'        → TaskService.delegateTask() — 사용자가 다른 에이전트에 작업 위임 시
                -- 'paused'           → ProjectService.pauseProject() — 프로젝트 일시정지로 작업 보류 시
                -- 'resumed'          → ProjectService.resumeProject() — 프로젝트 재개로 작업 재시작 시
                -- 'level_up'         → SkillService.checkLevelUp() — 작업 승인(approved) 후 스킬 레벨업 조건 충족 시
                --                      트리거 흐름: task:approved → SkillService.updateProficiency() → 레벨업 조건 확인
                --                      → 조건 충족 시 skills.level 갱신 + skills.level_up_at = now() + level_up 이벤트 생성
                --                      즉, skills.level_up_at은 이 이벤트의 created_at과 동일 시점을 기록
                --                      data: { "skillType": "coding", "prevLevel": "beginner", "newLevel": "intermediate" }
                --
                -- paused: 프로젝트 일시정지로 in_progress → pending 전환 시 기록
                --   data: { "reason": "project_paused", "projectId": "uuid" }
                -- resumed: 프로젝트 재개로 작업 재시작 시 기록
                --   data: { "reason": "project_resumed", "projectId": "uuid" }
  agent_id      UUID REFERENCES agents(id) ON DELETE SET NULL,
  data          JSONB,                   -- 이벤트별 추가 데이터
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_task_events ON task_events(task_id, created_at);
CREATE INDEX idx_task_events_agent ON task_events(agent_id, created_at);
CREATE INDEX idx_task_events_type ON task_events(event_type, created_at);
-- 이벤트 타입별 집계: 스킬 성장률 계산(approved/rejected 집계), 모니터링 뷰 에러율 계산
-- 에이전트 이력 조회 (GET /api/agents/:id/history), 스킬 통계 집계에 사용
-- API 노출: GET /api/tasks/:id/events 엔드포인트로 외부 조회 가능 (작업 이벤트 타임라인)
-- 또한 GET /api/agents/:id/history에서 에이전트별 이벤트 이력 조회에도 사용
-- 내부 전용이 아님 — 프론트엔드 작업 상세 화면에서 타임라인 표시에 활용
```

**event_type별 data JSONB 스키마**:

| event_type | data 구조 | 예시 |
|------------|----------|------|
| `created` | `{ createdBy: "user"\|"agent", parentTaskId?: string }` | `{ "createdBy": "user" }` |
| `assigned` | `{ agentId: string, agentName: string, matchScore?: number }` | `{ "agentId": "uuid", "agentName": "Developer Kim", "matchScore": 0.85 }` |
| `started` | `{ agentId: string }` | `{ "agentId": "uuid" }` |
| `progress` | `{ progress: number (0-100), message?: string }` | `{ "progress": 65, "message": "API 엔드포인트 3/5 완료" }` |
| `completed` | `{ resultSummary: string }` | `{ "resultSummary": "API 구현 완료" }` |
| `failed` | `{ error: string, errorCount: number }` | `{ "error": "LLM timeout", "errorCount": 2 }` |
| `approved` | `{ skillType: string, proficiencyDelta: number }` | `{ "skillType": "coding", "proficiencyDelta": 5 }` |
| `rejected` | `{ feedback: string, skillType: string }` | `{ "feedback": "테스트 누락", "skillType": "coding" }` |
| `delegated` | `{ fromAgentId: string, toAgentId: string, reason?: string }` | `{ "fromAgentId": "uuid1", "toAgentId": "uuid2" }` |
| `paused` | `{ reason: "project_paused", projectId: string }` | `{ "reason": "project_paused", "projectId": "uuid" }` |
| `resumed` | `{ reason: "project_resumed", projectId: string }` | `{ "reason": "project_resumed", "projectId": "uuid" }` |
| `level_up` | `{ skillType: string, prevLevel: string, newLevel: string }` | `{ "skillType": "coding", "prevLevel": "beginner", "newLevel": "intermediate" }` |
| `retried` | `{ attempt: number, prevError: string }` | `{ "attempt": 2, "prevError": "LLM timeout" }` |
| `escalated` | `{ reason: string, suggestion: string }` | `{ "reason": "3회 연속 실패", "suggestion": "다른 에이전트 위임 권장" }` |
| `learning_skipped` | `{ reason: string }` | `{ "reason": "LLM call failed during error pattern analysis" }` |
| `manual_step_verified` | `{ evidence: object[], checklist: object[] }` | (ManualStepVerification 참조) |
| `meeting_skipped_paused` | `{ meetingId: string }` | `{ "meetingId": "uuid" }` |

#### budget_settings 테이블

```sql
CREATE TABLE budget_settings (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  daily_limit_usd     NUMERIC(10, 2) NOT NULL CHECK (daily_limit_usd > 0),  -- 일일 예산 상한
  warning_threshold   INT NOT NULL DEFAULT 80 CHECK (warning_threshold BETWEEN 1 AND 100),   -- 경고 임계값 (%)
  block_threshold     INT NOT NULL DEFAULT 100 CHECK (block_threshold BETWEEN 1 AND 100),   -- 차단 임계값 (%)
  allow_over_budget   BOOLEAN NOT NULL DEFAULT false,  -- 예산 초과 허용 여부
  reset_hour          INT NOT NULL DEFAULT 0 CHECK (reset_hour BETWEEN 0 AND 23),           -- 예산 리셋 시각 (0-23)
  CONSTRAINT chk_threshold_order CHECK (warning_threshold <= block_threshold),
  timezone            VARCHAR(50) NOT NULL DEFAULT 'Asia/Seoul',
                      -- IANA 타임존 (예: 'Asia/Seoul', 'UTC')
                      -- BullMQ repeat.tz에 전달하여 정확한 시각에 리셋
                      -- Cloudflare Tunnel 외부 접속 시 서버 TZ와 무관하게 사용자 의도 반영
  scope               VARCHAR(10) NOT NULL DEFAULT 'total',
                      -- 'total' | 'runtime' | 'dev'
                      -- total: 런타임+개발 합산, runtime: 런타임만, dev: 개발만
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(scope)       -- scope별 1행만 허용 (total/runtime/dev 각각 최대 1개)
);
-- 기본 행 1개 (scope='total')로 전체 예산 관리
-- 런타임/개발 분리 관리 시 scope='runtime', scope='dev' 행 추가 (선택)
```

→ [비용 분석](04-llm-backend.md#비용-분석)

**예산 검증 로직**:

LLM 호출 시 예산 검증 순서:
1. `scope='total'` 행 조회 → 오늘 전체 사용량 vs `daily_limit_usd` 비교
2. `scope='runtime'` 또는 `scope='dev'` 행이 존재하면 → 해당 scope 사용량 추가 비교
3. 어느 하나라도 `block_threshold` 초과 → 호출 차단
4. 둘 다 없으면 (`scope='total'`만 존재) → total만 적용

즉 total이 상한, runtime/dev는 세부 제한 (둘 다 통과해야 호출 허용).

#### provider_settings 테이블

사용자가 설정 화면에서 입력하는 프로바이더별 Rate Limit 한도 저장.

```sql
CREATE TABLE provider_settings (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider        VARCHAR(50) NOT NULL UNIQUE,
                  -- 'anthropic' | 'openai' | 'google' | 'ollama'
  rpm_limit       INT CHECK (rpm_limit IS NULL OR rpm_limit > 0),  -- 분당 요청 수 한도 (사용자 입력, NULL이면 제한 없음)
  tpm_limit       INT CHECK (tpm_limit IS NULL OR tpm_limit > 0),  -- 분당 토큰 수 한도 (사용자 입력, NULL이면 제한 없음)
  internal_ratio  INT NOT NULL DEFAULT 80 CHECK (internal_ratio BETWEEN 1 AND 100),  -- 내부 적용 비율 (%) — 실제 한도의 N%를 내부 상한으로 사용
  max_concurrent  INT NOT NULL DEFAULT 3 CHECK (max_concurrent >= 1),               -- 프로바이더당 최대 동시 요청 수
  is_enabled      BOOLEAN NOT NULL DEFAULT true, -- 프로바이더 활성 여부
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- 초기 데이터: 각 프로바이더별 1행 (서버 최초 기동 시 seed)
-- Ollama: rpm_limit=NULL, tpm_limit=NULL, max_concurrent=1
```

- 슬라이딩 윈도우 추적은 Redis ZSET으로 수행 — 이 테이블은 한도 설정값만 저장
- `internal_ratio`로 실제 한도 대비 내부 적용 비율 조절 (기본 80%)
- **API 키 마스킹 (`key_masked`)**: 이 테이블에는 `key_masked` 컬럼이 없습니다. API 키는 환경변수(`.env`)에서만 관리되며, `GET /api/llm/providers` 응답에 포함되는 마스킹된 키 표시 (예: `sk-ant-...****`)는 **애플리케이션 레이어에서 런타임에 계산**하는 computed field입니다. 서비스 레이어에서 환경변수 값의 앞 8자 + `****` 형태로 생성하여 반환합니다. DB에는 저장되지 않습니다.

#### model_pricing 테이블

> **Cross-doc 참조**: 이 테이블은 [04-llm-backend.md](04-llm-backend.md#비용-분석)에서 비용 계산 로직의 핵심 참조 테이블로 사용됩니다.

LLM 호출 비용 계산에 사용하는 모델별 단가. `llm_call_logs.cost_usd` 산출의 기준.

```sql
CREATE TABLE model_pricing (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  model           VARCHAR(100) NOT NULL UNIQUE,  -- LiteLLM 모델 ID (예: "claude-haiku-4-5-20251001")
  provider        VARCHAR(50) NOT NULL,          -- 'anthropic' | 'openai' | 'google' | 'ollama'
  input_cost_per_million  NUMERIC(10, 4) NOT NULL DEFAULT 0,   -- 입력 토큰 100만개당 USD
  output_cost_per_million NUMERIC(10, 4) NOT NULL DEFAULT 0,  -- 출력 토큰 100만개당 USD
  is_local        BOOLEAN NOT NULL DEFAULT false,  -- Ollama 등 로컬 모델 (비용 0)
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- 초기 데이터: 시드 스크립트에서 주요 모델 단가 삽입
-- 가격 변경 시: PATCH /api/llm/pricing/:model API로 업데이트
-- 또는 설정 페이지에서 사용자가 직접 수정 가능
```

- **비용 계산**: `cost_usd = (tokens_input × input_cost / 1,000,000) + (tokens_output × output_cost / 1,000,000)`
- **미등록 모델**: model_pricing에 없는 모델로 LLM 호출 시 `cost_usd = 0` + Pino 경고 로그 ("Unknown model pricing: {model}")
- **갱신 안내**: 프로바이더 가격 변경 시 사용자가 설정 페이지에서 수동 업데이트 (자동 크롤링 없음)

### 삭제 정책

| 리소스 | 삭제 방식 | 이유 |
|--------|----------|------|
| 프로젝트 | **소프트 딜리트** (`deleted_at TIMESTAMPTZ`) | 실수 삭제 시 복구 가능, cascade 데이터 보존 |
| 에이전트 | **하드 딜리트** | 에이전트 재생성이 간단, FK cascade로 정리 (아래 동시 삭제 보호 참조) |
| 작업/채팅/미팅 | 프로젝트 cascade 따름 | 프로젝트 복구 시 함께 복구 |
| 채팅 단독 삭제 | **하드 딜리트** (`DELETE /api/chat/:projectId?confirm=true`) | 프로젝트 유지, 채팅만 영구 삭제. 개별 메시지는 소프트 딜리트 (content 대체) |
| LLM 로그 | 10일 후 자동 하드 딜리트 | 저장 공간 관리 |

**에이전트 동시 삭제 보호**:

에이전트 삭제 시 트랜잭션 내에서 여러 테이블을 업데이트해야 하므로 (current_task_id 정리, 팀 리드 승격 등), 동시 삭제 요청 시 트랜잭션 충돌이 발생할 수 있습니다.

- **삭제 트랜잭션 흐름**:
  1. `SELECT ... FOR UPDATE` 로 대상 에이전트 행 잠금
  2. `agents.current_task_id`가 있으면 해당 작업을 `pending`으로 전환 + 작업 재배정 큐 등록
  3. 팀 리드인 경우 → 다음 멤버로 리드 승격 또는 `teams.status = 'leaderless'`
  4. `DELETE FROM agents WHERE id = :agentId` (FK CASCADE로 skills, meeting_participants 등 정리)
- **트랜잭션 실패 시 재시도 로직**:
  - Serialization failure (`40001`) 또는 Deadlock detected (`40P01`) 에러 발생 시
  - 최대 3회 재시도, 지수 백오프 (100ms → 200ms → 400ms)
  - 3회 모두 실패 시 `INTERNAL_ERROR` 응답 + Pino 에러 로그 기록
  - 클라이언트에 "잠시 후 다시 시도해주세요" 메시지 반환

- 소프트 딜리트된 프로젝트: API 목록 조회에서 기본 제외, `?includeDeleted=true`로 포함 가능
- 복구: `PATCH /api/projects/:id { "restore": true }` → `deleted_at`을 NULL로 리셋
- 영구 삭제: 소프트 딜리트 후 30일 경과 시 배치 작업으로 하드 딜리트
- **30일 하드 딜리트 배치 로직** (매일 04:00, `budget_settings.timezone` 기준):
  1. `SELECT id FROM projects WHERE deleted_at IS NOT NULL AND deleted_at < now() - interval '30 days'` 로 대상 프로젝트 목록 조회
  2. 각 프로젝트에 대해 트랜잭션 내에서 순차 처리:
     - `project_files` 테이블에서 해당 프로젝트의 파일 목록 조회 → `UPLOAD_DIR`에서 물리 파일 삭제
     - `DELETE FROM projects WHERE id = :projectId` 실행 (하드 딜리트)
     - CASCADE 동작: `tasks` (→ `task_events`, `task_dependencies`도 CASCADE), `chat_messages`, `teams`, `meetings` (→ `meeting_participants`, `meeting_transcripts`도 CASCADE), `project_files` 모두 자동 삭제
  3. 배치 완료 후 `VACUUM ANALYZE` 실행 (대량 DELETE로 인한 bloat 방지)
  - 주의: `agents` 테이블은 프로젝트 CASCADE 대상이 아님 (에이전트는 프로젝트와 독립 생명주기)
  - `llm_call_logs`의 `task_id`는 `ON DELETE SET NULL`이므로 CASCADE 삭제 대상이 아님 (로그 보존)

### 영속성 전략

- **에이전트 상태 Source of Truth**: PostgreSQL (쓰기는 항상 PostgreSQL 먼저 → Redis 캐시 갱신)
- **서버 재시작 시 에이전트 상태 복구**: PostgreSQL에서 마지막 상태 로드 → Redis 캐시 재구축
- **채팅 이력 보관**: 전체 보관
- **파일/아티팩트 저장소**: 로컬 파일시스템

#### Redis 키 카탈로그

| 키 패턴 | 타입 | TTL | 용도 |
|---------|------|-----|------|
| `budget:{YYYY-MM-DD}:used` | STRING (atomic counter) | 48h | 일일 예산 사용량 |
| `budget:{YYYY-MM-DD}:pre_debit` | STRING | 48h | 사전 차감 예약금 |
| `routing_cache:{projectId}:{intentKeywords}` | STRING (JSON) | 24h | 비서 라우팅 캐시 |
| `dev-progress:{taskId}` | Pub/Sub channel | - | 개발 오케스트레이터 진행률 |
| `ws:seq` | STRING (INCR counter) | 없음 | WebSocket 전역 시퀀스 |
| `ws:event_buffer` | LIST | 이벤트별 5분 | WebSocket 이벤트 버퍼 (gap recovery) |
| `rate:{provider}:window` | ZSET | 자동 정리 | 프로바이더별 슬라이딩 윈도우 |
| `bull:*` | 다양 | BullMQ 관리 | BullMQ 큐 내부 키 (직접 조작 금지) |

### 디스크 사용량 관리

| 대상 | 정리 전략 | 주기 |
|------|----------|------|
| `llm_call_logs` | 10일 후 자동 삭제 (BullMQ `cleanup` 큐, 앱 레벨 배치) | 매일 03:00 (budget_settings.timezone 기준) |
| `task_events` | 90일 이전 이벤트 아카이빙 (JSON 파일 → 삭제) | 매일 03:30 (budget_settings.timezone 기준) |
| 소프트 딜리트 프로젝트 | 삭제 후 30일 경과 시 하드 딜리트 (관련 파일 포함) | 매일 04:00 (budget_settings.timezone 기준) |
| `uploads/` 디렉토리 | 프로젝트 하드 딜리트 시 연결된 파일 함께 삭제 | 프로젝트 삭제 시 |
| 고아 파일 | `project_files` 테이블에 없는 파일 탐지 → 삭제 | 주간 배치 |

- 디스크 사용량 모니터링: `GET /api/system/health` 응답에 `diskUsage` 필드 포함 (uploads 디렉토리 크기)
- 경고 임계값: uploads 디렉토리 > 10GB 시 시스템 알림

### DB 운영 전략

#### Connection Pooling

- Drizzle ORM + `postgres` (pg 드라이버) 내장 풀 사용
- 풀 크기: 최대 10 커넥션 (단일 사용자 + 에이전트 동시 작업 5개 기준 충분)
- 유휴 커넥션 타임아웃: 30초
- 환경변수로 조정 가능: `DATABASE_POOL_MAX=10`

#### VACUUM & 유지보수

| 대상 | 전략 | 비고 |
|------|------|------|
| `task_events` | autovacuum 기본 설정 유지 | INSERT 위주, UPDATE 적음 |
| `llm_call_logs` | 10일 삭제 후 수동 VACUUM (배치 작업에 포함) | 대량 DELETE 후 bloat 방지 |
| `chat_messages` | autovacuum 기본 설정 유지 | INSERT 위주 |
| 전체 DB | 주간 `VACUUM ANALYZE` (pg_cron, 일요일 05:00) | 통계 갱신 + 공간 회수 |

- PostgreSQL autovacuum은 기본 활성화 — 대부분의 테이블은 기본 설정으로 충분
- `llm_call_logs` 대량 삭제 후에만 명시적 VACUUM 필요

→ [에이전트 시스템](03-agent-system.md) | [API 설계](06-api.md)

---
