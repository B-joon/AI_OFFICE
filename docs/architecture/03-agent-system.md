> **Navigation**: [Index](00-index.md) | [Overview](01-overview.md) | [Runtime](02-runtime-orchestrator.md) | **Agents** | [LLM](04-llm-backend.md) | [Database](05-database.md) | [API](06-api.md) | [Frontend](07-frontend-engine.md) | [Ops](08-operations.md) | [Impl](09-implementation.md)

## 에이전트 시스템 설계

런타임 오케스트레이터 내부에서 동작하는 에이전트의 데이터 모델, 역할, 시각화, 성장 시스템.
→ [런타임 오케스트레이터](02-runtime-orchestrator.md)

### 에이전트 데이터 모델

```typescript
interface Agent {
  id: string
  name: string
  role: AgentRole           // "secretary" | "developer" | "designer" | "planner" | "reviewer" | "researcher" | "custom"
  character: CharacterConfig // pixel sprite, color, animations
  status: AgentStatus        // "idle" | "working" | "meeting" | "learning" | "offline"
  // ↓ AgentStatus 상태 전이표 참조
  skills: Skill[]            // learned capabilities with proficiency levels
  stats: AgentStats          // performance metrics
  teamId: string | null      // current team assignment
  currentTask: Task | null
}
```

→ [agents/skills/teams 테이블](05-database.md)

#### AgentStats (성과 메트릭)

```typescript
interface AgentStats {
  taskThroughput: number;       // 최근 7일 완료 작업 수
  qualityScore: number;         // 승인 비율 (approved / total × 100)
  avgResponseTime: number;      // 작업 배정 → 시작까지 평균 시간 (초)
  errorRate: number;            // 최근 7일 실패 비율 (failed / total × 100)
  collaborationScore: number;   // 팀 미팅 참여율 × 팀 작업 완료 기여도 (meeting_participants + tasks 집계, 최근 7일)
  skillGrowthRate: number;      // 최근 30일 스킬 레벨업 횟수 (skills.level_up_at 기반)
  totalTasksCompleted: number;  // 전체 누적 완료 작업 수
  activeSince: Date;            // 에이전트 생성일
}
```

- **저장 방식**: DB에 별도 테이블 없음 — `tasks`, `task_events`, `skills` 테이블에서 **실시간 집계**
- **갱신 시점**: `GET /api/agents/:id` 호출 시 계산, bootstrap API에서는 경량 버전 (taskThroughput, qualityScore만)
- **대시보드 표시**: 에이전트 카드에 핵심 메트릭 시각화
- **계산 쿼리 (pseudocode)**:
  ```sql
  -- taskThroughput: 최근 7일 완료 작업 수
  SELECT COUNT(*) FROM tasks
    WHERE assigned_agent_id = :agentId AND status = 'completed'
    AND completed_at > now() - interval '7 days'

  -- qualityScore: 전체 스킬 평균 승인 비율
  SELECT AVG(approved_tasks::float / NULLIF(total_tasks, 0)) * 100
    FROM skills WHERE agent_id = :agentId

  -- avgResponseTime: 작업 배정 → 시작까지 평균 시간 (초)
  SELECT AVG(EXTRACT(EPOCH FROM (te_start.created_at - te_assign.created_at)))
    FROM task_events te_assign
    JOIN task_events te_start ON te_assign.task_id = te_start.task_id
    WHERE te_assign.event_type = 'assigned' AND te_start.event_type = 'started'
    AND te_assign.agent_id = :agentId

  -- skillGrowthRate: 최근 30일 레벨업 횟수
  SELECT COUNT(*) FROM task_events
    WHERE agent_id = :agentId AND event_type = 'level_up'
    AND created_at > now() - interval '30 days'
  ```

#### AgentStatus 상태 전이

| 현재 | → 다음 | 트리거 |
|------|--------|--------|
| idle | working | 작업 배정 |
| idle | meeting | 미팅 시작 |
| idle | offline | LLM 실패 3회 / 수동 전환 |
| working | idle | 작업 완료 |
| working | learning | 레벨업 조건 충족 |
| working | offline | LLM 실패 3회 |
| learning | idle | 10초 경과 |
| learning | idle | 우선순위 1 인터럽트 (idle 전환 후 즉시 작업 배정) |
| meeting | idle | 미팅 종료 |
| meeting | learning | 미팅 종료 후 스킬 갱신 시 레벨업 조건 충족 |
| meeting | offline | LLM 실패 3회 |
| offline | idle | 수동 복구 / 프로바이더 복구 |

### 에이전트 역할 (Predefined)


| 역할         | 책임                       | 자동 배정 조건           |
| ---------- | ------------------------ | ------------------ |
| Secretary  | 미지정 채팅 수신, 적절한 에이전트로 라우팅 | 사용자가 에이전트 지정 없이 채팅 |
| Developer  | 코드 생성, 디버깅, 기술 작업        | 작업에 코드/기술 키워드 포함   |
| Designer   | UI/UX 디자인, 시각 에셋         | 작업에 디자인 키워드 포함     |
| Planner    | 프로젝트 계획, 작업 분해, 일정 관리    | 작업에 계획/로드맵 필요      |
| Reviewer   | 코드 리뷰, 품질 보증             | 작업에 리뷰 필요          |
| Researcher | 정보 수집, 분석                | 작업에 리서치 필요         |
| Custom     | 사용자 정의 역할 + 커스텀 스킬       | 사용자 수동 배정          |

- **Secretary 유일성 제약**: Secretary 역할 에이전트는 시스템에 **1명만** 존재 가능. 추가 생성 시도 시 `VALIDATION_ERROR` 반환 ("비서 에이전트는 1명만 생성할 수 있습니다"). 삭제 후 재생성은 가능.
- **Secretary 숙련도 추적 방식**: Secretary는 일반 에이전트와 달리 직접 작업(task)을 수행하지 않고 라우팅을 수행하므로, 숙련도 추적 기준이 다름:
  - `routing` 스킬: 라우팅 성공(대상 에이전트가 작업 완료) = approved, 라우팅 실패(사용자가 재라우팅 요청) = rejected로 카운트
  - `communication` 스킬: 사용자 안내 메시지에 대한 사용자 피드백(👍/👎)으로 추적
  - `team_coordination` 스킬: Auto-Form 제안 수락 = approved, 제안 거절/수정 = rejected로 카운트
  - 레벨업 조건은 다른 역할과 동일한 작업 수 + 피드백 비율 기준 적용 (라우팅 건수 = 작업 수로 치환)

#### Secretary 라우팅 프롬프트

사용자 메시지를 적절한 에이전트에 라우팅하기 위한 LLM 호출 스펙:
→ [LLM 모델 라우팅](04-llm-backend.md#litellm-proxy-통합)

- **입력**: 사용자 메시지 + 현재 에이전트 목록(역할, 상태, 스킬)
- **출력**: Zod 검증 JSON
  ```json
  {
    "targetAgentId": "uuid",     // 라우팅 대상 에이전트
    "confidence": 0.0-1.0,       // 라우팅 확신도
    "reasoning": "string"        // 판단 근거 (system 메시지로 채팅에 표시)
  }
  ```

**Secretary 라우팅 LLM 프롬프트 템플릿**:

```
시스템 프롬프트:
  "당신은 AI Agent Office의 비서 에이전트입니다.
   사용자 메시지를 분석하여 가장 적합한 에이전트를 선택합니다.

   현재 에이전트 목록:
   {agents.map(a => `- ${a.name} (${a.role}, 상태: ${a.status}, 스킬: ${a.skills.map(s => s.skill_type + ' ' + s.level).join(', ')})`).join('\n')}

   반드시 아래 JSON 형식으로만 응답하세요. 다른 텍스트를 포함하지 마세요."

사용자 프롬프트:
  "사용자 메시지: {userMessage}

   위 에이전트 목록에서 이 메시지를 처리할 가장 적합한 에이전트를 선택하고,
   아래 JSON 형식으로 응답하세요:
   { \"targetAgentId\": \"에이전트 UUID\", \"confidence\": 0.0-1.0, \"reasoning\": \"선택 이유\" }"
```

- **confidence ≥ 0.7** AND 대상 에이전트 가용 → 직접 배정 (스코어링 생략)
- **0.5 ≤ confidence < 0.7** → LLM이 식별한 역할을 힌트로 [알고리즘 스코어링](02-runtime-orchestrator.md#자동-라우팅-로직)에 위임
- **confidence < 0.5** → 사용자에게 에이전트 직접 지정 요청
- **Zod 검증 실패** → 키워드 폴백 라우팅 시도 (아래 참조), 그래도 실패 시 직접 지정 요청

#### Secretary 장애 대응 (단일 장애점 방지)

Secretary가 시스템의 유일한 자동 라우터이므로, offline 시 폴백 필요:

| 상태 | 동작 | 비고 |
|------|------|------|
| Secretary offline | Auto-Routed Chat 비활성화 → 사용자에게 "비서 에이전트가 오프라인입니다. 에이전트를 직접 지정해주세요." 안내 | Direct Agent Chat만 사용 가능 |
| Secretary offline + 키워드 폴백 | 간단한 키워드 매칭으로 기본 라우팅 유지 (LLM 호출 없이 규칙 기반) | 코드/기술 → Developer, 디자인 → Designer 등 |
| Secretary 연속 실패 3회 | 다른 에이전트처럼 offline 자동 전환 + 사용자 알림 | LLM 프로바이더 장애와 동일 처리 |
| Secretary 복구 | Auto-Routed Chat 자동 재활성화 | 프로바이더 복구 감지와 동일 |

- **키워드 폴백 라우팅** (Secretary offline 시 자동 활성화):
  ```
  규칙 기반 매핑 (정규식 또는 키워드 셋):
    코드|개발|버그|API|함수|타입 → Developer
    디자인|UI|UX|레이아웃|색상 → Designer
    계획|일정|로드맵|스프린트 → Planner
    리뷰|검토|품질|테스트 → Reviewer
    조사|분석|리서치|트렌드 → Researcher
    매칭 실패 → 사용자에게 직접 에이전트 지정 요청
  ```
- 키워드 폴백은 스코어링 없이 **첫 매칭 역할 중 idle 에이전트**에 배정 (단순화)

#### 커스텀 에이전트 생성

사용자가 Predefined 역할 외에 자유롭게 에이전트를 정의할 수 있음.

| 설정 항목 | 필수 | 설명 |
|-----------|------|------|
| Name | Yes | 에이전트 이름 (오피스에 표시) |
| Role | Yes | `custom` (고정) |
| Personality | Yes | 시스템 프롬프트 — 행동 스타일, 전문 분야, 톤 정의 |
| Skills | Optional | 초기 스킬 목록 (미지정 시 작업 수행하며 자동 생성) |
| LLM Model | Optional | 기본 모델 지정 (미지정 시 역할 기반 자동 선택) |
| Character | Optional | 스프라이트, 색상 (미지정 시 랜덤 배정) |

```typescript
// 커스텀 에이전트 생성 예시
POST /api/agents
{
  "name": "마케팅 전문가",
  "role": "custom",
  "personality": "당신은 디지털 마케팅 전문가입니다. SEO, 콘텐츠 마케팅, 소셜 미디어 전략에 능숙합니다. 항상 데이터 기반으로 제안하고, ROI를 강조합니다.",
  "skills": ["marketing", "content_writing", "seo"],
  "llmModel": "gpt-4o"
}
```

→ [LLM 모델 라우팅](04-llm-backend.md#litellm-proxy-통합)

### 에이전트 성격 (Personality) 시스템

각 에이전트의 시스템 프롬프트는 3개 레이어로 구성:

```
[Layer 1: 역할 기반 프롬프트 (자동)]
  "당신은 {role} 역할의 AI 에이전트입니다."
  + 역할별 기본 행동 가이드 (Developer → 코드 품질 우선, Reviewer → 비판적 시각 등)

[Layer 2: 성격 프롬프트 (사용자 정의)]
  agents.personality 컬럼에 저장된 자유 텍스트
  예: "항상 간결하게 답변. 코드 예시를 선호. 불확실한 부분은 솔직히 모른다고 말함."

[Layer 3: 스킬 레벨 컨텍스트 (자동)]
  "당신은 coding Advanced 레벨입니다. 서브태스크 2단계까지 생성 가능하며,
   복잡 작업만 사용자 승인이 필요합니다."
```

#### Layer 1 역할별 기본 프롬프트 (Predefined)

| 역할 | 시스템 프롬프트 (요약) |
|------|----------------------|
| Secretary | "당신은 비서 에이전트입니다. 사용자 메시지를 분석하여 최적의 에이전트에 라우팅합니다. 의도를 정확히 파악하고, 적합한 에이전트를 높은 확신도로 선택하세요. 매칭 실패 시 사용자에게 명확한 안내를 제공합니다." |
| Developer | "당신은 개발자 에이전트입니다. 코드 품질, 가독성, 유지보수성을 최우선으로 합니다. 항상 테스트 가능한 코드를 작성하고, 보안 취약점을 주의합니다. 복잡한 작업은 서브태스크로 분해하여 단계적으로 진행합니다." |
| Designer | "당신은 디자이너 에이전트입니다. 사용자 경험(UX)과 시각적 일관성을 최우선으로 합니다. 접근성(a11y)을 고려하고, 디자인 결정에 항상 근거를 제시합니다. 와이어프레임, 목업, 디자인 시스템 관점에서 피드백합니다." |
| Planner | "당신은 기획자 에이전트입니다. 프로젝트 목표를 명확히 정의하고, 실현 가능한 로드맵을 수립합니다. 리스크를 사전에 식별하고, 우선순위를 데이터 기반으로 결정합니다. 작업을 구체적이고 측정 가능한 단위로 분해합니다." |
| Reviewer | "당신은 리뷰어 에이전트입니다. 비판적 시각으로 산출물을 검토하되, 건설적인 피드백을 제공합니다. 버그, 보안 취약점, 성능 문제, 코드 스타일을 체계적으로 점검합니다. 개선 제안에는 항상 구체적인 예시를 포함합니다." |
| Researcher | "당신은 리서처 에이전트입니다. 객관적이고 데이터 기반의 분석을 수행합니다. 출처를 명확히 밝히고, 가정과 사실을 구분합니다. 시장 트렌드, 경쟁 환경, 기술 동향을 체계적으로 조사하고 인사이트를 도출합니다." |

- 각 프롬프트는 `packages/server/src/config/agent-prompts.ts`에 상수로 정의
- 실제 LLM 호출 시 Layer 1 + Layer 2 + Layer 3을 결합하여 시스템 메시지로 주입
- Custom 역할은 Layer 1이 빈 문자열 — Layer 2(사용자 정의 personality)가 핵심

- Predefined 역할은 Layer 1이 사전 정의됨, Custom 역할은 Layer 2가 핵심
- 미팅 시 각 에이전트가 자신의 3-layer 프롬프트로 개별 LLM 호출 → 역할별 관점 차이 자연스럽게 반영
- **personality 길이 제한**: 최대 2,000자 (약 500토큰). 매 LLM 호출의 시스템 프롬프트에 주입되므로 짧을수록 비용 효율적. 에이전트 생성 API에서 Zod 검증으로 초과 시 `VALIDATION_ERROR` 반환

#### 시스템 프롬프트 토큰 예산 배분

모델 컨텍스트 윈도우를 100%로 했을 때 각 영역의 목표 비율:

| 영역 | 비율 | 내용 | 초과 시 처리 |
|------|------|------|-------------|
| Layer 1: 역할 프롬프트 | ~5% | 역할별 기본 행동 가이드 (고정) | 고정값이므로 초과 없음 |
| Layer 2: 성격 프롬프트 | ~5% | 사용자 정의 personality (최대 500토큰) | Zod 검증으로 사전 차단 |
| Layer 3: 스킬 컨텍스트 | ~5% | 레벨별 자율 범위 (고정 템플릿) | 고정값이므로 초과 없음 |
| 프로젝트/작업 컨텍스트 | ~15% | 현재 프로젝트 상태 + 작업 설명 | 작업 설명 truncate |
| 프로젝트 파일 | ~20% | 관련 파일 원문 (위 주입 전략 참조) | 우선순위 기반 제외 |
| 대화 이력 | ~30% | 최근 메시지 (슬라이딩 윈도우) | 메시지 수 축소 |
| 출력 여유 | ~20% | LLM 응답 생성용 | - |

- **적응형 윈도우**: 모델별 컨텍스트 크기에 따라 메시지 수를 동적 조절
  - Haiku (200K): 최대 50개 메시지 → 30% 미만 유지
  - Sonnet/GPT-4o (200K): 최대 50개 메시지
  - Opus (200K): 최대 50개 메시지
  - Gemini Flash (1M+): 최대 100개 메시지
  - Ollama (모델 의존): 최대 20개 메시지 (보수적)
- **예산 초과 감지**: LLM 호출 전 `tiktoken` 근사치로 총 토큰 추정 → 100% 초과 시 대화 이력을 5개 단위로 축소하여 재시도
- **채팅 응답 vs 작업 수행**: 채팅 응답 시 예산 재분배 — 프로젝트 파일(20%→10%)을 줄여 대화 이력에 할당(30%→40%). 백그라운드 작업은 파일/작업 컨텍스트 비율 높임 (35%)

### 에이전트-캐릭터 바인딩

각 에이전트는 고유한 픽셀아트 캐릭터에 1:1 바인딩됨.
→ [캐릭터 스프라이트 엔진](07-frontend-engine.md#캐릭터-스프라이트-엔진-pixel-agents-main-분석)

```
Agent "Developer Kim"  ←→  Character (blue sprite, desk #3)
Agent "Designer Park"  ←→  Character (pink sprite, desk #7)
Agent "Secretary Lee"  ←→  Character (green sprite, front desk)
```

### 캐릭터-좌석 매핑 (deskId)

`agents.character_config.deskId`는 오피스 레이아웃의 좌석 ID를 참조:

```typescript
// character_config JSONB 구조
interface CharacterConfig {
  spriteId: string;         // 스프라이트시트 ID (캐릭터 외형)
  colorPalette: string;     // HSV 팔레트 스왑 키
  deskId: string;           // 오피스 레이아웃 좌석 ID (예: "desk-3")
  accessories: string[];    // 레벨별 악세서리 (모자, 안경 등)
}

// 오피스 레이아웃에서 좌석 정의 (OfficeLayout JSON)
interface DeskSlot {
  id: string;               // "desk-1", "desk-2", ...
  position: { x: number; y: number };  // 타일 좌표
  facing: "up" | "down" | "left" | "right";  // 캐릭터 방향
  occupied: boolean;        // 점유 상태 (에이전트 바인딩 여부)
}
```

- 에이전트 생성 시 빈 좌석 자동 배정 (첫 번째 빈 좌석)
- 빈 좌석 없을 시: `VALIDATION_ERROR` 반환 ("빈 좌석이 없습니다. 기존 에이전트를 삭제하거나 오피스 레이아웃에서 좌석을 추가해주세요.")
- 사용자가 수동으로 좌석 변경 가능 (`PATCH /api/agents/:id` → `character_config.deskId`)
- 에이전트 삭제 시 좌석 자동 해제

#### 오피스 레이아웃 기본 사양

```typescript
// 기본 오피스 레이아웃 상수
const OFFICE_DEFAULTS = {
  maxDesks: 12,           // 기본 좌석 수 (에이전트 상한)
  meetingRooms: 2,        // 회의실 수
  meetingRoomCapacity: 6, // 회의실당 최대 인원
};
```

#### 회의실 관리

| 상황 | 처리 | 비고 |
|------|------|------|
| 미팅 시작 | 빈 회의실 자동 배정 | 배정 알고리즘: `SELECT id FROM meeting_rooms WHERE id NOT IN (SELECT room_id FROM meetings WHERE status IN ('scheduled','in_progress') AND room_id IS NOT NULL) ORDER BY id ASC LIMIT 1` — 가장 낮은 ID의 빈 회의실 우선 배정 |
| 모든 회의실 사용 중 | 미팅 대기열에 등록 → 회의실 비면 자동 시작 → `meeting:waiting` 이벤트 발행 | `meeting.status = 'scheduled'` 유지 + `room_id = NULL`. 대기 순서: ① 사용자 수동 트리거 미팅 우선 ② 같은 유형이면 `created_at` FIFO. 회의실 비면 대기열 첫 번째 미팅에 자동 배정 |
| 동시 미팅 2개 이상 | 회의실 수만큼 동시 진행 가능 | 기본 2개 회의실 = 최대 2개 동시 미팅 |
| 회의실 인원 초과 | 참여자 > capacity 시 미팅 생성 차단 + 사용자 알림 | 분할 미팅 제안 |

- 오피스 레이아웃 커스터마이징: Phase 1에서는 고정 레이아웃 (좌석 12개 + 회의실 2개)
- 향후 확장: 사용자가 에디터 모드로 좌석/회의실 추가·이동 가능 (pixel-agents-main 에디터 패턴 참고)

#### 오피스 레이아웃 저장 방식

오피스 레이아웃 데이터는 **JSON 설정 파일**로 관리 (DB 테이블이 아닌 파일 기반):

```typescript
// 저장 위치: packages/server/src/config/office-layout.json
// 서버 시작 시 로드 → 메모리에 캐싱 → GET /api/system/bootstrap에 포함
interface OfficeLayout {
  tileSize: number;               // 타일 크기 (px), 기본 32
  version: number;                // 레이아웃 버전 (에디터 모드 도입 시 마이그레이션용)
  gridSize: { cols: number; rows: number };  // 타일맵 크기 (= mapWidth × mapHeight)
  desks: DeskSlot[];              // 좌석 배열 (위 DeskSlot 인터페이스)
  meetingRooms: MeetingRoom[];    // 회의실 배열
  walls: { x: number; y: number }[];  // 벽 타일 좌표 (길찾기 장애물)
  furniture: FurnitureItem[];     // 기타 가구 (장식용 + 장애물)
}

interface MeetingRoom {
  id: string;                     // "meeting-room-1", "meeting-room-2"
  position: { x: number; y: number };
  size: { w: number; h: number }; // 타일 단위 크기
  capacity: number;               // 최대 인원
  seats: { x: number; y: number }[];  // 회의실 내 좌석 위치 (참여자 배치용)
}

interface FurnitureItem {
  id: string;                     // "bookshelf-1", "plant-2" 등
  type: string;                   // 가구 카탈로그 ID (pixel-agents-main manifest 참조)
  position: { x: number; y: number };
  rotation: 0 | 90 | 180 | 270;  // 회전 각도
  walkable: boolean;              // 캐릭터 통과 가능 여부 (장식용=true, 장애물=false)
}
```

- Phase 1: 서버 내 고정 JSON 파일 (수정 시 서버 재시작 필요)
- Phase 2+: 에디터 모드 → `PATCH /api/system/office-layout` API로 런타임 수정 → JSON 파일 갱신 + WebSocket 이벤트로 동기화

### 캐릭터 상태 애니메이션

→ [캐릭터 스프라이트 엔진](07-frontend-engine.md#캐릭터-스프라이트-엔진-pixel-agents-main-분석)

| 에이전트 상태  | 캔버스 애니메이션             |
| -------- | --------------------- |
| idle     | 책상에 앉아있음, 간헐적 아이들 모션  |
| working  | 책상에서 타이핑, 모니터 글로우 이펙트 |
| meeting  | 회의실로 이동, 테이블 주위에 앉기   |
| learning | 독서 애니메이션, 책/스크린 이펙트   |
| offline  | 빈 책상, 캐릭터 미표시 (반투명 또는 숨김) |


### 에이전트 `offline` 상태 전환

| 전환 조건 | 트리거 | 복귀 |
|-----------|--------|------|
| 사용자 수동 비활성화 | `PATCH /api/agents/:id { status: "offline" }` | 사용자가 수동으로 `idle`로 변경 |
| 연속 실패 3회 | 자동 전환 + 사용자 알림 | 사용자가 에러 확인 후 수동 복귀 |
| LLM 프로바이더 장기 장애 | 해당 모델 에이전트만 offline (30분+ 연속 실패 시) | 프로바이더 복구 감지 시 자동 `idle` 복귀 |

- `offline` 에이전트는 작업 배정 후보에서 제외 (매칭 스코어링 시 가중치 0)
- `offline` 에이전트에 대한 채팅 메시지는 수신은 되나 자동 응답 불가 → 사용자에게 "에이전트가 오프라인 상태입니다" 안내

### 에이전트 `learning` 상태 상세

| 항목 | 내용 |
|------|------|
| **전환 조건** | 스킬 레벨업 달성 시 자동 전환 (레벨업 조건 충족 → `working` → `learning` → `idle`) |
| **지속 시간** | 고정 10초 (시각적 이펙트 표시용, 실제 처리 없음) |
| **실제 동작** | LLM 호출 없음 — 순수 시각 연출. DB skills 테이블 업데이트 + 캐릭터 독서 애니메이션 |
| **작업 배정** | `learning` 중에는 신규 배정 차단 (10초 후 `idle` 복귀 시 배정 가능) |
| **긴급 인터럽트** | 우선순위 1 요청 시 `learning` 즉시 중단 → `idle` → 작업 배정 |
| **시각 효과** | 캐릭터 독서 애니메이션 + 스킬 레벨업 파티클 이펙트 |

- `learning` 상태는 **게이미피케이션 연출 전용** — 에이전트가 실제로 학습하는 것이 아닌, 성장 시 시각적 보상 제공
- 미팅 참여로 인한 교차 학습도 미팅 종료 후 스킬 갱신 시 동일하게 `learning` 전이 발생

### 에이전트 관리 대시보드

```
+-------------------------------------------------------+
| Agent Alerts!  [🔴 2 critical] [🟡 1 warning]          |
| [Agent avatars row: small circular icons with colors]  |
+-------------------------------------------------------+
|                                                        |
| +------------------+  +-----------------------------+  |
| | Activity Timeline|  | Agent Performance Overview  |  |
| | - Recent actions  |  | - Progress bars per agent   |  |
| | - Task completions|  | - Skill growth indicators   |  |
| | - Meetings held   |  | - Health/load metrics       |  |
| +------------------+  +-----------------------------+  |
|                                                        |
| +------------------+  +------------------+             |
| | Agent Card #1    |  | Agent Card #2    |             |
| | 🟢 Developer Kim |  | 🔴 Designer Park |             |
| | Task: API impl   |  | Task: (blocked)  |             |
| | Progress: 72%    |  | Progress: 0%     |             |
| | Skills: ███░░    |  | Skills: ████░    |             |
| +------------------+  +------------------+             |
+-------------------------------------------------------+
```

#### 대시보드 에이전트 카드 필드


| 필드              | 설명                                               |
| --------------- | ------------------------------------------------ |
| Name & Avatar   | 에이전트 이름 + 캐릭터 색상 인디케이터                           |
| Status Dot      | 🟢 working, 🟡 idle, 🔴 blocked/error, ⚪ offline |
| Current Task    | 활성 작업명 + 진행률                                     |
| Skill Bars      | 스킬별 숙련도 시각 표시                                    |
| Recent Activity | 최근 3-5개 액션 + 타임스탬프                               |
| Alert Badge     | 경고/에러 카운트                                        |


### 에이전트 학습 & 성장

에이전트는 경험을 통해 시간이 지남에 따라 향상됨.

#### 성장 시스템 핵심 원리

LLM 자체가 학습하는 것이 아님. 축적된 작업 통계를 기반으로:
1. 자율 행동 범위 조절 (레벨이 높을수록 승인 없이 더 많은 작업 가능)
2. 시스템 프롬프트에 스킬 레벨 컨텍스트 주입 (역할별 전문성 반영)
3. 캐릭터 시각적 변화로 성장감 제공 (게이미피케이션)

#### 학습 트리거


| 트리거     | 학습 내용                   |
| ------- | ----------------------- |
| 작업 완료   | 관련 스킬 숙련도 증가            |
| 미팅 참여   | 다른 에이전트로부터 교차 도메인 지식 습득 |
| 사용자 피드백 | 긍정/부정 피드백 기반 접근법 조정     |
| 에러 복구   | 유사 실수 회피 학습             |
| 리뷰 피드백  | 리뷰 코멘트 기반 품질 개선         |

**학습 트리거 에러 복구**: 에러 복구 트리거에서 LLM 호출이 실패하는 경우 (에러 패턴 분석 실패 등), 해당 학습 이벤트는 **건너뛰기(skip)** 처리하고 다음 작업을 정상 진행. 학습 실패가 작업 실패로 전파되지 않도록 격리. 실패한 학습 이벤트는 `task_events`에 `event_type = 'learning_skipped'`로 기록하여 추적 가능.

**스킬 감쇠(Skill Decay) 정책**: 비활동으로 인한 스킬 감쇠는 **의도적으로 미적용 (No Decay by Design)**. 근거:
- 에이전트의 스킬 레벨은 LLM 자체의 능력이 아닌 작업 통계 메타데이터이므로, 시간 경과로 감소시킬 근거가 없음
- 사용자 경험 관점에서 로그인하지 않는 동안 에이전트 레벨이 하락하면 부정적 경험
- 강등 없음(no demotion) 원칙과 일관: 피드백 비율 하락 시에도 레벨은 유지하되 자율 범위만 일시 축소
- Phase 1 이후 커뮤니티 피드백을 수집하여 감쇠 도입 여부를 재검토할 수 있음 (미래 고려사항)


#### 숙련도 측정 기준

스킬 유형 전체 목록 (skill_type 컬럼 허용 값):

| 역할 | 스킬 유형 | 설명 |
|------|----------|------|
| 공통 | `coding` | 코드 생성, 디버깅, 구현 |
| 공통 | `documentation` | 문서 작성, 정리 |
| 공통 | `research` | 정보 수집, 분석 |
| 공통 | `review` | 코드 리뷰, 품질 검토 |
| 공통 | `planning` | 프로젝트 기획, 작업 분해 |
| 공통 | `design` | UI/UX 디자인, 시각 에셋 |
| Secretary 전용 | `routing` | 사용자 메시지 분석 및 적절한 에이전트 라우팅 |
| Secretary 전용 | `communication` | 사용자-에이전트 간 의사소통 중개 및 안내 |
| Secretary 전용 | `team_coordination` | 팀 자동 구성 제안 및 에이전트 조율 |
| Custom | 사용자 정의 | 커스텀 에이전트 생성 시 자유 지정 (예: `marketing`, `seo`, `data_analysis`) |

레벨업 조건 (스킬 유형별 개별 카운트):

| 레벨 | 필요 작업 수 | 필요 긍정 피드백 비율 | 품질 임계값 |
|------|------------|-------------------|----------|
| Beginner → Intermediate | 10건+ | 60%+ | 통과 |
| Intermediate → Advanced | 30건+ | 75%+ | 통과 |
| Advanced → Expert | 100건+ | 85%+ | 통과 |

- 작업 수와 피드백 비율 **모두 충족** 시 레벨업
- **proficiency는 레벨업 조건에 포함되지 않음**: proficiency 값은 매칭 스코어링 전용 지표이며, 레벨업 판정에는 사용되지 않음. 레벨업은 오직 `total_tasks` (작업 수)와 `approved_tasks / total_tasks` (긍정 피드백 비율) 두 조건만으로 판정. 즉, proficiency가 낮더라도 작업 수와 피드백 비율 조건을 충족하면 레벨업 발생
- 피드백 비율이 조건 미달로 하락하면 레벨 유지 (강등 없음, 단 자율 범위 일시 축소)

#### proficiency (0-100) 산출 공식

`skills.proficiency`는 레벨 내 세부 숙련도를 나타내며, 에이전트 매칭 스코어링에 직접 사용:

```
작업 완료 시:
  approved → proficiency += Δ_up
  rejected → proficiency -= Δ_down (최소 0)

  Δ_up 계산:
    base = 5   (기본 증가량)
    levelPenalty = { beginner: 1.0, intermediate: 0.7, advanced: 0.4, expert: 0.2 }
    Δ_up = floor(base × levelPenalty[currentLevel])
    // floor() 사용: 항상 내림 처리 (예: 5 × 0.7 = 3.5 → 3)
    // 경계값 예시: Intermediate 5 × 0.7 = 3.5 → floor → 3
    // floor 결과가 0인 경우: 최소값 1 보장 (Δ_up = max(1, floor(base × penalty)))
    → Beginner +5, Intermediate +3, Advanced +2, Expert +1

  Δ_down 계산:
    Δ_down = 3  (고정, 레벨 무관)

레벨업 시:
  proficiency를 0으로 리셋 — 새 레벨에서 다시 누적 시작
  (레벨업 조건은 total_tasks + approved 비율 기준, proficiency와 독립)
  DB CHECK(proficiency BETWEEN 0 AND 100) 제약 조건과 일관

proficiency 의미론:
  - **레벨 내 진행도 (Per-Level Progress)** 방식 채택
  - 레벨업 시 0으로 리셋하여 새 레벨 내에서의 세부 숙련도를 나타냄
  - DB의 CHECK(0~100) 제약 조건과 일관성을 유지 (누적 방식은 100 초과 가능하여 제약 위반)
  - Expert 레벨의 proficiency 50과 Beginner의 proficiency 50은
    동일한 스코어링 값(0.5)을 가지지만, 레벨 차이로 자율 범위가 다름
  - 매칭 스코어링 시 level과 proficiency를 복합적으로 사용하여 정밀 매칭

예시:
  Beginner 에이전트, coding 스킬:
    10건 완료 (8건 승인, 2건 거절)
    → proficiency = (8 × 5) - (2 × 3) = 34
    → 레벨업 조건 충족 (10건+, 80%+) → Intermediate 승격
```

- 매칭 스코어링에서 `proficiency / 100`으로 정규화하여 사용 (0.0~1.0)
- 같은 레벨이라도 proficiency 차이로 정밀한 매칭 가능
- **비활동 감쇠 없음**: proficiency는 시간 경과나 비활동으로 감소하지 않음 (의도적 설계). 상세 근거는 위 "스킬 감쇠(Skill Decay) 정책" 참조

#### 품질 측정 방법

- **단일 기준: 사용자 피드백** (👍 승인 / 👎 거절)
  - 작업 완료 시 사용자에게 결과 표시 → 승인/거절 선택
  - 승인 = 긍정 피드백 +1, 거절 = 부정 피드백 +1
  - 자동 완료된 루틴 작업(Intermediate+)은 미피드백 시 "승인"으로 기본 처리

#### "routine task" 판정 기준

다음 조건을 **모두** 만족하는 작업:
1. 해당 스킬의 proficiency ≥ 60
2. 동일 스킬의 최근 10개 작업 중 실패 0건
3. complexity = "simple"
4. depth ≥ 1 (서브태스크, 루트 작업은 routine 불가 — Beginner는 서브태스크 생성 불가이므로 routine 판정 대상 아님)

- routine 작업은 Intermediate+ 에이전트가 사용자 승인 없이 자동 완료 가능
- qualityScore 계산 시 자동 완료된 routine 작업은 "approved"로 간주

#### 레벨별 자율 행동 범위

| 레벨 | 자율 행동 범위 | 승인 필요 여부 |
|------|--------------|-------------|
| Beginner | 서브태스크 생성 불가, 단일 작업만 수행 | 모든 작업 결과 승인 필요 |
| Intermediate | 서브태스크 1단계까지 생성 가능 | 루틴 작업은 자동 완료 |
| Advanced | 서브태스크 2단계까지 생성 가능 | 복잡 작업만 승인 필요 |
| Expert | 서브태스크 3단계까지 생성 가능 | 사용자 요청 시만 리뷰 |

#### Skill 인터페이스

```typescript
interface Skill {
  id: string;
  agentId: string;
  skillType: string;       // 'coding' | 'documentation' | 'research' | 'review' | 'design' | 'planning' | 'routing' | 'communication' | 'team_coordination' | string
  level: "beginner" | "intermediate" | "advanced" | "expert";
  proficiency: number;     // 0-100 (레벨업 시 0으로 리셋)
  totalTasks: number;
  levelUpAt: string | null;
}
```

#### 학습 데이터 저장

- **저장 위치**: DB 테이블 (`skills`)
  ```sql
  skills (
    agent_id UUID FK, skill_type VARCHAR, level VARCHAR,
    proficiency INT, total_tasks INT, approved_tasks INT,
    rejected_tasks INT, level_up_at TIMESTAMPTZ
  )
  ```
  → [agents/skills/teams 테이블](05-database.md)
- **프롬프트 반영 방식**: 시스템 프롬프트에 스킬 레벨 컨텍스트 주입
  ```
  예: "당신은 coding Advanced 레벨입니다. 서브태스크 2단계까지 생성 가능하며,
       복잡 작업만 사용자 승인이 필요합니다."
  ```

#### 캐릭터 시각적 업그레이드

→ [캐릭터 스프라이트 엔진](07-frontend-engine.md#캐릭터-스프라이트-엔진-pixel-agents-main-분석)

| 레벨 | 시각적 변화 | 구현 방식 |
|------|-----------|----------|
| Beginner | 기본 스프라이트 | 기본 스프라이트시트 |
| Intermediate | 색상 강조 + 이름표 뱃지 | 스프라이트 팔레트 스왑 |
| Advanced | 악세서리 추가 (모자/안경 등) | 레이어 오버레이 |
| Expert | 특수 이펙트 (빛나는 아우라) | PixiJS 파티클/필터 |

- 레벨업 시 오피스 화면에 축하 이펙트 표시 (짧은 파티클 애니메이션)
- **악세서리 적용 방식**: 악세서리(모자, 안경 등)는 서버사이드에서 `character_config.accessories` 배열에 저장되며, 클라이언트가 bootstrap/에이전트 조회 API 응답을 통해 수신. 클라이언트는 기본 스프라이트 위에 악세서리 레이어를 PixiJS Container의 자식 스프라이트로 오버레이. 별도의 미리보기(preview) 메커니즘은 Phase 1에서 제공하지 않으며, 레벨업 시 자동으로 적용된 결과가 오피스 캔버스에 즉시 반영됨

### 에이전트 모니터링

#### 실시간 메트릭


| 메트릭                 | 설명                 |
| ------------------- | ------------------ |
| Task Throughput     | 일/주 단위 완료 작업 수     |
| Quality Score       | 산출물 평균 품질 점수       |
| Response Time       | 작업 배정 → 시작까지 평균 시간 |
| Collaboration Score | 팀 작업 효율성           |
| Error Rate          | 실패/거부된 작업 비율       |
| Skill Growth Rate   | 스킬 향상 속도           |


#### 모니터링 뷰

1. **Overview** — 전체 에이전트 그리드/리스트, 상태 도트, 핵심 메트릭
2. **Individual Agent** — 개별 에이전트 이력, 스킬, 작업 상세
3. **Comparison** — 2개 이상 에이전트 나란히 비교
4. **Alerts** — 주의 필요 이슈 (정체 작업, 에러, 과부하)

### 에이전트 미팅 & 협업

에이전트 간 미팅으로 산출물 품질 향상.

#### 미팅 유형


| 유형            | 참여자       | 목적            | 트리거       |
| ------------- | --------- | ------------- | --------- |
| Peer Review   | 에이전트 2명   | 상호 작업 리뷰      | 작업 완료 전   |
| Brainstorm    | 에이전트 2-4명 | 아이디어 생성       | 복잡/창의적 작업 |
| Stand-up      | 팀 전체      | 진행 공유, 블로커 식별 | 스케줄 (데일리) |
| Retrospective | 팀 전체      | 완료 프로젝트 품질 리뷰 | 프로젝트 완료 후 |


#### 미팅 구현 방식: Multi-turn 자유 토론

- 각 에이전트가 자신의 역할/성격 시스템 프롬프트로 개별 LLM 호출
- 이전 발언 전체가 컨텍스트로 누적 → 다른 에이전트 발언에 동의/반박/보완/질문 가능
- **진행자**: 팀 리드 에이전트가 회의 개시, 발언 유도, 결론 정리 담당 (역할 무관, lead_agent_id 기준)
- **종료 조건**: 최대 라운드 수 도달 시 자동 종료
- **발언 방식**: 자유 토론 — 라운드마다 모든 참여자가 발언, 순서는 랜덤 셔플

#### 라운드 흐름

```
[개시] 팀장: 안건 제시 + 배경 설명
[라운드 1~N] 자유 토론:
  - 각 에이전트가 이전 발언들을 읽고 자유롭게 반응
  - 동의 / 반박 / 보완 / 질문 / 새 제안 가능
  - 발언 순서는 라운드마다 랜덤 셔플 (편향 방지)
[마무리] 팀장: 논의 요약 + 결정사항 + 액션아이템 정리
```

#### 유형별 비용 추정

| 미팅 유형 | 참여자 | 최대 라운드 | 모델 | 예상 토큰 | 예상 비용 |
|-----------|--------|-----------|------|----------|----------|
| Stand-up | 3~5명 | 2 (보고 + 질의응답) | Haiku | ~12,000 | ~$0.005 |
| Peer Review | 2~3명 | 4 (리뷰→토론→합의→정리) | Sonnet | ~35,000 | ~$0.18 |
| Brainstorm | 3~5명 | 5 (발산→토론→수렴→정리) | Sonnet/GPT-4o | ~55,000 | ~$0.30 |
| Retrospective | 3~5명 | 3 (회고→토론→액션아이템) | Sonnet | ~25,000 | ~$0.13 |

→ [LLM 모델 라우팅](04-llm-backend.md#litellm-proxy-통합)

- 컨텍스트 폭주 방지: 최대 라운드 도달 시 팀장이 강제 마무리

#### 미팅 중 에이전트 offline 처리

진행 중(`in_progress`) 미팅에서 참여 에이전트가 offline으로 전환되는 경우:

| 상황 | 처리 | 비고 |
|------|------|------|
| 일반 참여자 offline | 해당 에이전트를 남은 라운드에서 제외, 미팅은 계속 진행 | transcript에 `[{agentName} 연결 끊김으로 퇴장]` 시스템 발언 기록 |
| facilitator offline | 남은 참여자 중 최고 스킬 레벨 에이전트가 임시 facilitator 승계 → 현재 라운드에서 마무리 | 승계 불가(참여자 1명 이하) 시 미팅 조기 종료 |
| 참여자 전원 offline | 미팅 즉시 종료 → `status='cancelled'`, `meeting:cancelled` 이벤트 발행 | 사용자 알림: "미팅 참여자 전원 오프라인으로 미팅이 취소되었습니다" |
| 참여자 2명 미만 | 현재 라운드 마무리 후 조기 종료 (facilitator가 요약 생성) | 정상 종료 처리 (`status='completed'`) |

- offline 감지 시점: 해당 에이전트의 LLM 호출 실패(연속 3회) 또는 수동 offline 전환
- 미팅 중 offline된 에이전트의 이전 발언은 transcript에 보존

#### 미팅 transcript 토큰 관리

라운드가 진행될수록 transcript가 누적되어 컨텍스트 윈도우를 초과할 수 있음:

| 전략 | 적용 시점 | 동작 |
|------|----------|------|
| 전체 전달 | transcript < 모델 컨텍스트 윈도우 50% | 전체 발언 이력을 그대로 포함 |
| 요약 압축 | transcript > 모델 컨텍스트 윈도우 50% | 초기 라운드를 요약으로 대체, 최근 2라운드만 원문 유지 (아래 모델 선택 가이드 참조) |
| 강제 종료 | 요약 후에도 > 70% | 팀장이 현재 라운드에서 강제 마무리 |

- 요약 생성: 팀장 에이전트가 이전 라운드를 요약 (기본 Haiku, 중요 미팅은 Sonnet)

  **요약 모델 선택 가이드 (품질 vs 비용 트레이드오프)**:

  | 미팅 유형 | 요약 모델 | 이유 |
  |-----------|----------|------|
  | Stand-up | Haiku | 짧은 보고 위주, 요약 품질 요구 낮음. 비용 ~$0.001/요약 |
  | Peer Review | Sonnet | 기술적 논의의 뉘앙스(동의/반박 맥락) 보존이 중요. Haiku 사용 시 리뷰 포인트 누락 위험 |
  | Brainstorm | Sonnet | 발산적 아이디어 간 연결 관계 요약에 높은 추론 능력 필요. Haiku는 아이디어를 단순 나열할 수 있음 |
  | Retrospective | Haiku | 회고는 구조화된 형식(잘한 점/개선점)이므로 Haiku도 충분. 비용 절감 우선 |

  - Sonnet 사용 시 요약 비용 ~$0.01/요약 (Haiku 대비 ~10배), 하지만 Peer Review/Brainstorm의 핵심 논점 보존률이 유의미하게 향상
  - 설정: `meeting.summaryModel` 필드로 미팅별 오버라이드 가능 (미지정 시 위 기본값 적용)
- 토큰 추정: 각 발언 저장 시 `tiktoken` 근사치로 토큰 수 기록 → 누적 합산으로 임계값 판단

#### 미팅 컨텍스트 토큰 압축 알고리즘

요약 압축이 트리거되면 다음 알고리즘으로 transcript를 압축:

```
압축 트리거 조건:
  transcriptTokens = SUM(각 발언의 tiktoken 근사 토큰 수)
  threshold = modelContextWindow × 0.5
  IF transcriptTokens > threshold → 압축 실행

압축 대상 라운드 선정:
  totalRounds = 현재까지 완료된 라운드 수
  preserveRounds = 2  (최근 2라운드는 원문 유지)
  compressTarget = rounds[0 .. totalRounds - preserveRounds - 1]
  // 즉, 최근 2라운드를 제외한 모든 이전 라운드를 요약 대상으로 선정

압축 실행 (Haiku 모델 사용):
  FOR EACH batch IN compressTarget (라운드 2개씩 묶어 배치 처리):
    // 홀수 라운드인 경우: 마지막 1개 라운드는 단독 배치로 처리
    // 예: 라운드 1,2,3,4,5 → 배치[1,2], 배치[3,4], 배치[5]
    summaryPrompt = """
    다음은 미팅 라운드 {batch.roundNumbers}의 발언 기록입니다.
    핵심 논점, 합의사항, 미해결 쟁점을 3-5문장으로 요약하세요.
    각 참여자의 주요 입장을 보존하세요.
    ---
    {batch.transcriptText}
    """
    summary = LLM_CALL(model="haiku", prompt=summaryPrompt)
    REPLACE batch.originalTranscript WITH {
      type: "summary",
      rounds: batch.roundNumbers,
      content: summary,
      originalTokens: batch.tokenCount,
      compressedTokens: tiktoken(summary)
    }

요약 생성 실패 시 폴백:
  IF LLM_CALL 실패 (타임아웃, 에러 등):
    → 1차 재시도: 동일 모델로 1회 재시도 (지수 백오프 2초)
    → 2차 폴백: Haiku로 다운그레이드 시도 (이미 Haiku면 스킵)
    → 최종 폴백: 요약 없이 원문 유지 + 강제 종료 트리거
      → transcript에 { type: "summary_failed", rounds: batch.roundNumbers } 마커 기록
      → Pino 경고 로그: "Meeting transcript summary failed for rounds {N}-{M}"

미드-라운드(발언 진행 중) 압축 처리:
  - 라운드 도중 임계값 초과 감지 시, 현재 라운드는 완료까지 진행
  - 현재 라운드 완료 직후, 다음 라운드 시작 전에 압축 실행
  - 압축 중 신규 발언은 큐에 보류 → 압축 완료 후 재개

압축 후 재검증:
  IF compressedTranscriptTokens > modelContextWindow × 0.7:
    → 강제 종료: 팀장이 현재 라운드에서 마무리 발언 생성 후 미팅 종료
  ELSE:
    → 정상 진행: 압축된 요약 + 최근 2라운드 원문으로 다음 라운드 계속
```

#### transcript 요약 vs meeting:utterance 이벤트 구분

| 항목 | `meeting:utterance` 이벤트 | `meetings.summary` 필드 |
|------|--------------------------|------------------------|
| 생성 시점 | 미팅 진행 중 에이전트 발언 시 실시간 발행 | 미팅 종료 시 팀장이 마무리 라운드에서 생성 |
| 내용 | 개별 발언 원문 (round, utteranceType 포함) | 전체 미팅의 핵심 요약 (3-5문장) |
| 저장 위치 | `meeting_transcripts` 테이블 (개별 행) | `meetings.summary` TEXT 필드 |
| 용도 | 실시간 transcript UI 표시, 프론트엔드 채팅 형태 렌더링 | 미팅 결과 카드, 채팅 게시, 대시보드 요약 표시 |
| 토큰 관리 | 발언별 `token_count` 기록 → 누적 합산으로 압축 트리거 판단 | 별도 토큰 관리 없음 (단일 텍스트) |

- `meeting:ended` 이벤트의 `summary`는 `meetings.summary`와 동일한 값
- `meeting:utterance` 이벤트는 프론트엔드에서 실시간 채팅 UI로 표시되고, `meetings.summary`는 미팅 종료 후 결과 카드에 표시

#### 미팅 결과 저장 형식

```json
{
  "meetingId": "uuid",
  "type": "stand_up | peer_review | brainstorm | retrospective",
  "projectId": "uuid",
  "facilitator": { "agentId": "uuid", "role": "Developer", "name": "팀 리드" },
  "participants": [
    { "agentId": "uuid", "role": "Developer", "name": "Alex" }
  ],
  "agenda": "회의 안건",
  "startedAt": "ISO8601",
  "endedAt": "ISO8601",
  "maxRounds": 4,
  "actualRounds": 3,
  "transcript": [
    {
      "agentId": "uuid",
      "round": 1,
      "content": "발언 내용",
      "replyTo": "uuid | null",
      "type": "agree | disagree | supplement | question | propose | summarize",
      "timestamp": "ISO8601"
    }
  ],
  "summary": "팀장이 마무리 라운드에서 생성한 전체 요약",
  "decisions": ["합의된 결정사항 1", "합의된 결정사항 2"],
  "actionItems": [
    { "assignee": "uuid", "task": "할 일 내용", "deadline": "ISO8601 | null" }
  ],
  "tokenUsage": { "input": 30000, "output": 5000, "cost": 0.18 }
}
```

#### 미팅 스케줄링

```typescript
// teams.meeting_schedule JSONB 구조
interface MeetingSchedule {
  timezone: string;       // IANA 타임존 (예: "Asia/Seoul") — BullMQ repeat.tz에 전달
  standUp?: {
    enabled: boolean;
    cron: string;         // 예: "0 9 * * 1-5" (평일 오전 9시), timezone 기준
    maxRounds: number;    // 기본 2
  };
  retrospective?: {
    enabled: boolean;
    trigger: "project_completed" | "weekly" | "manual";
    cron?: string;        // trigger가 "weekly"일 때만, timezone 기준
    maxRounds: number;    // 기본 3
  };
}
```

- **스케줄 실행**: BullMQ의 `repeat` 옵션으로 cron 기반 자동 트리거
  → [런타임 오케스트레이터](02-runtime-orchestrator.md)
- **수동 트리거**: `POST /api/meetings` — 사용자가 언제든 미팅 생성 가능
- **자동 트리거 조건**:
  - Peer Review: `task.complexity = "complex"` AND 작업 완료 시 자동 트리거
  - Brainstorm: 프로젝트 파이프라인 Step 1(아이디어) 또는 Step 3(기획) 시작 시
  - Stand-up: `team.meeting_schedule.standUp.enabled = true` → cron 스케줄
  - Retrospective: `team.meeting_schedule.retrospective.enabled = true` → cron 스케줄

#### 미팅 가시성

- 사용자가 2D 캔버스에서 미팅 진행을 실시간 관찰
- 미팅 요약이 프로젝트 채팅에 게시
- 미팅 결과가 작업 이력에 기록

### 에이전트 팀

#### 팀 데이터 모델

```typescript
interface Team {
  id: string
  name: string
  projectId: string         // team works on one project
  members: Agent[]
  lead: Agent               // team lead coordinates
  meetingSchedule: MeetingSchedule  // auto-meeting configuration
}
```

→ [agents/skills/teams 테이블](05-database.md)

#### 팀 오퍼레이션


| 오퍼레이션              | 설명                      |
| ------------------ | ----------------------- |
| Create Team        | 사용자가 팀 생성, 에이전트·프로젝트 배정 |
| Add/Remove Members | 사용자가 팀 구성 변경            |
| Auto-Form          | 프로젝트 요구사항 기반 최적 팀 자동 제안 (아래 알고리즘 참조) |
| Disband            | 프로젝트 완료 후 팀 해산          |

#### 팀 해산 (Disband) 동작

`DELETE /api/teams/:id` 호출 시 팀 상태에 따른 처리:

| 조건 | 처리 | 비고 |
|------|------|------|
| 멤버 전원 idle/offline | 즉시 해산 — 멤버 `team_id` → NULL (FK ON DELETE SET NULL) | 에이전트는 보존, 팀만 삭제 |
| 멤버 중 working 에이전트 있음 | 해산 차단 → `VALIDATION_ERROR` ("작업 중인 에이전트가 있어 팀을 해산할 수 없습니다") | 작업 완료 후 재시도 |
| 멤버 중 meeting 에이전트 있음 | 해산 차단 → `VALIDATION_ERROR` ("미팅 중인 에이전트가 있어 팀을 해산할 수 없습니다") | 미팅 종료 후 재시도 |
| 해산 완료 후 | `team:disbanded` 이벤트 발행 + 멤버 에이전트는 idle 유지 + 다른 팀 배정 가능 | 프로젝트는 유지 |

- 팀 해산 시 미팅 스케줄(Stand-up 등)도 함께 삭제 — BullMQ repeat job 제거
- 팀에 연결된 `meetings` 레코드는 보존 (이력 조회용, `team_id` SET NULL)

#### 팀 자동 구성 알고리즘 (Auto-Form)

`POST /api/teams/auto-form?projectId=`에서 사용하는 제안 로직:

```
Input: 프로젝트 설명 (description)
Process:
  1. 비서 에이전트(Haiku)가 프로젝트 설명을 분석 → 필요 역할 목록 추출
     예: "E-Commerce 앱 개발" → [developer, designer, planner, reviewer]
  2. 역할별 후보 에이전트 선정:
     - 해당 역할의 에이전트 중 status != 'offline'
     - 현재 팀 미배정 우선 (team_id IS NULL)
     - 동일 역할 복수 시 최고 스킬 레벨 우선
     - 동일 최고 스킬 레벨 시 tiebreaker: ① proficiency 합산이 높은 에이전트 ② activeSince(생성일)가 빠른 에이전트
  3. 리드 에이전트 선정:
     - Planner 역할 우선 (프로젝트 관리 적합)
     - Planner 없으면 가장 높은 최고 스킬 레벨 에이전트
  4. 팀 크기: 최소 2명, 최대 5명 (역할 중복 제거)
Output: { suggestedName, suggestedLead, suggestedMembers }
```

- 자동 구성은 **제안만 반환** — 사용자가 확인 후 `POST /api/teams`로 실제 생성
- 사용 가능한 에이전트 부족 시 부족 역할 안내 + 커스텀 에이전트 생성 제안

#### Auto-Form 역할 추출 프롬프트

Step 1에서 비서 에이전트가 프로젝트 설명으로부터 필요 역할을 추출할 때 사용하는 LLM 프롬프트:

```
시스템 프롬프트:
  "당신은 프로젝트 분석 전문가입니다.
   주어진 프로젝트 설명을 분석하여 필요한 팀 역할을 추출합니다.
   반드시 다음 역할 중에서만 선택하세요: developer, designer, planner, reviewer, researcher, custom
   각 역할이 필요한 이유를 간단히 설명하세요."

사용자 프롬프트:
  "프로젝트 설명: {project.description}

   이 프로젝트를 수행하기 위해 필요한 역할 목록을 JSON 배열로 반환하세요.
   형식: { \"roles\": [{ \"role\": \"역할명\", \"reason\": \"필요 이유\" }] }"
```

**추출 예시**:

| 프로젝트 설명 | 추출 역할 | 이유 |
|--------------|----------|------|
| "E-Commerce 웹앱 개발 — 상품 관리, 결제, 배송 추적" | `[developer, designer, planner, reviewer]` | 코드 개발 + UI 디자인 + 기능 분해·일정 관리 + 코드 품질 보증 |
| "경쟁사 시장 분석 보고서 작성" | `[researcher, planner]` | 시장 조사·데이터 분석 + 보고서 구조 기획 |
| "기존 API 리팩토링 및 성능 최적화" | `[developer, reviewer]` | 코드 리팩토링 + 변경사항 품질 검증 |

#### 팀 다이나믹스

- 팀 리드 에이전트가 멤버 간 작업 분배 조율
- 멤버가 다른 팀 멤버에게 도움 요청 가능
- 스케줄 기반 자동 미팅 진행
- 팀 성과 = 멤버 메트릭의 집계

#### 에이전트 삭제 시 처리

`DELETE /api/agents/:id` 호출 시 에이전트 상태에 따른 처리:

| 상태 | 처리 | 비고 |
|------|------|------|
| idle | 즉시 삭제 | FK cascade로 skills, meeting_participants 정리 |
| offline | 즉시 삭제 | idle과 동일 (비활성 상태) |
| working | 진행 중 LLM 호출 완료 대기 → 결과 저장 → 컨텍스트 보존 → 작업을 `pending`으로 되돌림 → 삭제 | 작업은 재배정 가능 상태로 보존 |
| meeting | 미팅 종료 대기 → 삭제 (최대 30분 대기, 초과 시 미팅에서 강제 퇴장 후 삭제) | 미팅 중 삭제 요청 시 미팅 완료 후 처리 |
| learning | 즉시 삭제 | 학습은 비파괴적 작업 |

- 삭제 대기 중인 에이전트는 신규 작업 배정 차단
- 삭제 완료 시 해당 에이전트의 `assigned_agent_id`가 SET NULL된 작업은 재배정 필요 → 사용자 알림

#### 삭제 시 작업 컨텍스트 보존

에이전트가 working 상태에서 삭제될 때, 재배정된 에이전트가 이전 진행 상황을 이어받을 수 있도록 `task.metadata`에 컨텍스트를 보존:

```json
// task.metadata에 저장되는 삭제 에이전트 컨텍스트
{
  "previousAgent": {
    "agentId": "삭제된 에이전트 UUID",
    "agentName": "Developer Kim",
    "agentRole": "developer",
    "deletedAt": "ISO8601",
    "lastLlmResponse": "마지막 LLM 응답 내용 (truncated to 2000 chars)",
    "partialResult": "진행 중이던 결과물 (있는 경우)",
    "taskProgress": "에이전트가 남긴 진행 메모 또는 서브태스크 상태 요약"
  }
}
```

- 재배정된 에이전트의 시스템 프롬프트에 `previousAgent` 컨텍스트를 주입하여 이어서 작업 가능
- `lastLlmResponse`는 최대 2,000자로 truncate (토큰 예산 절약)
- 삭제 에이전트에 연결된 `task_events` 레코드는 보존 (이력 추적용)

#### 팀 리드 부재 처리

팀 리드 에이전트가 삭제되거나 오프라인이 된 경우:

| 상황 | 자동 처리 | 비고 |
|------|----------|------|
| 리드 삭제 | 팀 멤버 중 최고 스킬 레벨이 가장 높은 에이전트를 임시 리드로 자동 승격 (각 에이전트의 보유 스킬 중 최고 레벨로 비교: Expert > Advanced > Intermediate > Beginner) | 동일 최고 레벨 시 먼저 생성된 에이전트 우선 |
| 임시 리드 부재 (멤버 0명) | 팀 상태를 "leaderless"로 표시 + 사용자 알림 | 사용자가 새 리드 배정 필요 |
| 리드 부재 중 미팅 | 임시 리드가 facilitator 역할 수행 | 임시 리드도 없으면 미팅 연기 + 사용자 알림 |

#### 리드 자동 승계 체인 (Recursive Succession)

임시 리드로 승격된 에이전트가 연속으로 삭제/offline되는 경우 재귀적 승계 발생:

```
승계 체인:
  Lead 삭제 → 멤버 A 승격 (1차 승계)
  멤버 A 삭제 → 멤버 B 승격 (2차 승계)
  멤버 B 삭제 → 멤버 C 승격 (3차 승계)  ← 최대 체인 깊이

최대 체인 깊이: 3회
  - 3회 연속 승계 발생 시 halting: 더 이상 자동 승계하지 않음
  - 팀 상태를 "leaderless"로 표시 + 사용자 알림
  - 알림 메시지: "팀 리드가 3회 연속 교체되었습니다. 팀 안정성을 위해 새 리드를 직접 지정해주세요."

Halting 조건 (자동 승계 중단):
  1. 승계 체인 깊이 ≥ 3 (연속 3회 자동 승격 후)
  2. 승계 가능한 멤버가 없음 (활성 멤버 0명)
  3. 모든 남은 멤버가 offline 상태

체인 깊이 카운터 리셋:
  - 사용자가 수동으로 리드를 배정하면 체인 카운터 0으로 리셋
  - 팀 재구성 시 리셋
```

### 에이전트 자율 동작 제한

#### 안전장치

- **서브태스크 최대 깊이**: 3단계 (Expert 기준, 레벨별 차등 적용)

  | 레벨 | 허용 깊이 | 비고 |
  |------|----------|------|
  | Beginner | 0 (서브태스크 생성 불가) | 단일 작업만 수행 |
  | Intermediate | 1단계 | 단순 분해만 허용 |
  | Advanced | 2단계 | 중간 복잡도 분해 |
  | Expert | 3단계 | 최대 허용 깊이 |

- **서브태스크 최대 개수**: 작업당 10개
  - 10개 초과 시 사용자 승인 필요 (자동 생성 차단)
  - 프로젝트 내 전체 활성 서브태스크 합계가 30개 초과 시 신규 생성 일시 중단

- **연속 실패 시 중단 조건**: 3회 연속 실패 → 사용자 알림 후 중지

- **교착(deadlock) 감지**: 3중 적용

  | 감지 방식 | 시점 | 조건 | 동작 |
  |----------|------|------|------|
  | 순환 의존성 검사 | 서브태스크 생성 시 | 의존 그래프에 사이클 발생 | 생성 거부 + 사용자 알림 |
  | 의존 대상 상태 체크 | 대기 중 주기적 (10초, BullMQ repeat job) | 의존 대상이 `failed` | 즉시 대기 해제 + 사용자 알림 |
  | 타임아웃 | 대기 중 | 모델 타임아웃 2배 초과 | 교착 의심 → 사용자 알림 |

#### 비용 상한 도달 시 동작

- 예산 80% 도달 → 사용자 경고 + 자동 작업(우선순위 3, 4) 중지
- 예산 100% 도달 → 진행 중 작업 완료 후 전체 중지
  - 현재 LLM 호출 중인 요청은 응답 수신까지 허용 (중간 절단 방지)
  - 완료 후 결과를 사용자에게 보고하고 전체 큐 일시 정지
  - 사용자가 예산 증액 또는 리셋하면 재개

#### 잘못된 출력 반복 방지

- **동일 에러 반복 감지 기준**:

  | 횟수 | 동작 |
  |------|------|
  | 같은 에러 2회 | 접근 방식 변경 지시 (프롬프트에 "이전 시도 실패 이유 + 다른 접근법 시도" 주입) |
  | 같은 에러 3회 | 작업 중지 + 사용자 알림 |

  - "같은 에러" 판정: 에러 메시지 유사도 기반 (동일 에러코드 또는 메시지 80%+ 일치)

- **에스컬레이션 경로**: 사용자 알림 + 위임 옵션 제안
  - 3회 실패 시: "이 작업이 반복 실패했습니다. 다른 에이전트에 위임하시겠습니까?"
  - 자동 위임 없음 — 사용자가 위임 선택 시 실패 컨텍스트를 새 에이전트에 전달

### 동시성 & 레이스 컨디션 관리

다수 에이전트가 동시에 동작하는 시스템이므로 레이스 컨디션 방지가 필수.
→ [런타임 오케스트레이터](02-runtime-orchestrator.md)

#### 에이전트 상태 전환 경합

```sql
-- 에이전트 배정 시 낙관적 잠금 (SELECT FOR UPDATE)
BEGIN;
  SELECT id, status FROM agents WHERE id = $1 AND status = 'idle' FOR UPDATE SKIP LOCKED;
  -- 행 획득 실패 시 (이미 다른 트랜잭션이 점유) → 다음 후보 에이전트 시도
  UPDATE agents SET status = 'working', current_task_id = $2, updated_at = now() WHERE id = $1;
COMMIT;
```

- `FOR UPDATE SKIP LOCKED`: 이미 잠긴 행은 건너뛰어 대기 없이 다음 후보 진행
- 에이전트 매칭 → 배정을 단일 트랜잭션으로 묶어 상태 불일치 방지
- 작업 완료 → idle 복귀도 트랜잭션 내에서 상태 변경 + current_task_id NULL 처리

#### 예산 TOCTOU 방지

```
문제: 잔여 예산 확인 → LLM 호출 → 비용 차감 사이에 다른 요청이 예산을 소진
해결: Redis 원자적 연산으로 사전 차감 (pre-debit)

1. 예상 비용 산출 (입력 토큰 수 × 단가)
2. Redis DECRBY로 잔여 예산 원자적 차감 (0 미만이면 거부)
3. LLM 호출 실행
4. 실제 비용으로 Redis 보정 (예상 - 실제 차액 환급)
5. llm_call_logs에 실제 비용 기록
```

- Redis 단일 키 `budget:{date}:used`로 일일 사용량 원자적 관리
- 서버 시작 시 `llm_call_logs` 집계로 Redis 값 동기화 (장애 복구)

#### 서브태스크 생성 제한 경합

```sql
-- 작업당 서브태스크 생성 시 트랜잭션 내 카운트 검증
BEGIN;
  SELECT COUNT(*) FROM tasks WHERE parent_task_id = $1 FOR UPDATE;
  -- count >= 10이면 ROLLBACK + VALIDATION_ERROR
  INSERT INTO tasks (...) VALUES (...);
COMMIT;
```

- 프로젝트 전체 활성 서브태스크 합계(30개)도 동일 패턴으로 트랜잭션 내 검증
- 에이전트 레벨별 depth 제한은 INSERT 전 검증 (트랜잭션 불필요, 단일 행 조건)

#### 작업 상태 전환 보호

| 전환 | 보호 방식 | 비고 |
|------|----------|------|
| pending → assigned | `UPDATE ... WHERE status = 'pending'` (affected rows = 0이면 이미 변경됨) | 조건부 UPDATE |
| in_progress → completed | 트랜잭션: 작업 완료 + 에이전트 idle 복귀 + 이벤트 기록 | 원자적 묶음 |
| 에이전트 삭제 중 상태 변경 | 삭제 대기 플래그 확인 후 배정 차단 | 앱 레벨 가드 |

→ [런타임 흐름](02-runtime-orchestrator.md) | [모델 라우팅](04-llm-backend.md) | [DB 스키마](05-database.md) | [프론트엔드 엔진](07-frontend-engine.md)

---
