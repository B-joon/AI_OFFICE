> **Navigation**: [Index](00-index.md) | [Overview](01-overview.md) | **Runtime** | [Agents](03-agent-system.md) | [LLM](04-llm-backend.md) | [Database](05-database.md) | [API](06-api.md) | [Frontend](07-frontend-engine.md) | [Ops](08-operations.md) | [Impl](09-implementation.md)

## 런타임 오케스트레이터 (제품)

사용자 채팅 → AI 에이전트 작업 → 2D 시각화까지의 실시간 흐름 관리.

### 런타임 흐름

```
[사용자 채팅 입력]
       │
       ▼
[비서 에이전트 (라우터)] ──→ 의도 분석, 프로젝트 스코프 판별
       │
       ▼
[에이전트 매처] ──→ 적합한 에이전트 선택 (역할, 스킬, 가용성 기준)
       │
       ▼
[매칭된 에이전트] ──→ LLM API 호출로 작업 수행
       │
       ├──→ [2D 오피스 상태 업데이트] ──→ 캐릭터 이동, 미팅 애니메이션
       │
       └──→ [결과/이력 저장소] ──→ 채팅 응답, 대시보드 업데이트
```

→ [에이전트 상태 전이 상세](03-agent-system.md#agentstatus-상태-전이)

### 런타임 에이전트 → LLM 매핑


| 에이전트 역할   | LLM 백엔드     | 이유                   |
| --------- | ----------- | -------------------- |
| 비서 (라우터)  | Haiku       | 빠른 의도 분류, 저비용, 높은 빈도 |
| 일반 작업자    | Sonnet      | 코딩/분석 등 주요 작업        |
| 시니어/아키텍트  | Opus        | 복잡한 의사결정, 깊은 추론      |
| 문서/콘텐츠 작성 | GPT-4o      | 창의적 글쓰기 강점           |
| 대용량 코드 리뷰 | Gemini 2.5 Flash | 1M+ 컨텍스트 윈도우    |
| 단순 변환/포맷팅 | Ollama (로컬) | 무료, 낮은 지연            |

→ [LLM 백엔드 전략 상세](04-llm-backend.md)

### 런타임 에이전트 상태 → 2D 시각화

```
에이전트 상태          오피스 캔버스 표현
─────────────────────────────────────────
idle (대기)      →   책상에 앉아있음
working (작업중) →   모니터 앞에서 타이핑 애니메이션
meeting (회의)   →   회의실로 이동, 다른 에이전트와 대화
learning (학습)  →   독서 애니메이션, 책/스크린 이펙트
offline (오프)   →   빈 책상, 캐릭터 미표시 (반투명 또는 숨김)

캔버스 전용 전이 상태 (DB에 저장하지 않음, 프론트엔드에서만 사용):
─────────────────────────────────────────
thinking (사고)  →   working 중 LLM 응답 대기 시 말풍선 (...) 표시
done (완료)      →   작업 완료 직후 이펙트 → 1~2초 후 idle로 자동 전환
error (오류)     →   에러 발생 시 빨간 느낌표 → 3초 후 기존 상태로 복귀
```

### 채팅 시스템

사용자-에이전트 간 주요 인터페이스. 모든 명령과 결과가 채팅을 통해 전달.

#### 채팅 모드


| 모드                | 설명                        | 흐름                               |
| ----------------- | ------------------------- | -------------------------------- |
| Direct Agent Chat | 사용자가 특정 에이전트를 선택하여 대화     | User → 선택된 에이전트 → 응답             |
| Auto-Routed Chat  | 에이전트 미지정, 비서 에이전트가 자동 라우팅 | User → 비서 → 의도 분석 → 최적 에이전트 → 응답 |


#### 자동 라우팅 로직

2단계로 구성: **① Secretary LLM 호출 (의도 분석)** → **② 알고리즘 스코어링 (에이전트 선택)**

```
Input: 사용자 메시지 텍스트
Process:

  ── 1단계: Secretary LLM 호출 (Haiku) ──
  1. 비서 에이전트가 메시지 + 에이전트 목록(역할, 상태, 스킬)을 LLM에 전달
  2. LLM 출력 (Zod 검증):
     { targetAgentId, confidence (0.0~1.0), reasoning }
     → [Secretary LLM 스펙 상세](03-agent-system.md#secretary-라우팅-프롬프트)
  3. confidence ≥ 0.7 AND 해당 에이전트가 가용 상태 → 직접 배정 (2단계 스킵, 하단 확인 정책 참조)
     - confidence ≥ 0.9: 확인 없이 즉시 배정
     - 0.7 ≤ confidence < 0.9: 사용자 확인 요청 + 30초 타임아웃 후 자동 배정
  4. 0.5 ≤ confidence < 0.7 → 2단계 알고리즘 스코어링으로 진행 (LLM이 식별한 역할을 힌트로 사용)
  4-1. confidence < 0.5 → 사용자에게 직접 지정 요청 (2단계 스킵)
  5. Zod 검증 실패 → 키워드 폴백 라우팅 시도 (03-agent-system.md 참조), 그래도 실패 시 사용자에게 직접 지정 요청

  ── 2단계: 알고리즘 스코어링 (LLM 식별 역할 기반) ──
  6. 해당 역할의 에이전트 후보 필터링:
     - 코드/기술 → Developer
     - 디자인/UI/비주얼 → Designer
     - 계획/일정/로드맵 → Planner
     - 리뷰/품질 → Reviewer
     - 리서치/분석 → Researcher
  7. 후보 에이전트 스코어링 (가중 합산, 최고점 에이전트 선택):
     - 스킬 숙련도 매칭 (가중치 50%) — `proficiency / 100` (0.0~1.0 정규화)
     - 현재 작업량 (가중치 30%) — `1 - (activeTasks / MAX_TASKS)` (MAX_TASKS=5, 0.0~1.0, 작을수록 높은 점수)
     - 가용 상태 (가중치 20%) — idle=1.0, working=0.5, meeting/offline=0 (미팅/오프라인은 후보 제외)
     - **최종 점수**: `skill×0.5 + workload×0.3 + availability×0.2` (0.0~1.0)
     - **동점 처리**: 최종 점수 동일 시 ① 스킬 레벨이 높은 에이전트 ② 생성일이 빠른 에이전트(activeSince) 순으로 결정
  8. 선택된 에이전트에 메시지 전달
  9. 사용자에게 선택 결과·이유 알림 (Secretary reasoning 포함)
     ── 자동 라우팅 사용자 응답 타임아웃 ──
     - Step 9에서 사용자에게 "이 에이전트에 배정할까요?" 확인을 요청하는 경우:
       → 30초 이내 사용자 응답 없으면 자동 배정 확정 (기본 동작)
       → 채팅에 "30초 내 변경 없어 {에이전트명}에 자동 배정되었습니다" 알림 표시
       → 배정 후에도 사용자가 "에이전트 변경" 명령으로 재배정 가능
     - confidence ≥ 0.9인 경우: 확인 없이 즉시 배정 (높은 확신)
     - 0.7 ≤ confidence < 0.9인 경우: 사용자 확인 요청 + 30초 타임아웃 후 자동 배정
     - 0.5 ≤ confidence < 0.7인 경우 (2단계 스코어링): 스코어링 결과 최고 점수 에이전트로 즉시 배정
     - confidence < 0.5인 경우: 사용자에게 직접 지정 요청
  10. 매칭 실패 시 (후보 0명):
     - 전원 offline → "현재 가용한 에이전트가 없습니다. 에이전트 상태를 확인해주세요." 안내
     - 전원 meeting → "모든 에이전트가 미팅 중입니다. 미팅 종료 후 자동으로 전달됩니다." + 메시지 큐잉 (최대 대기 10분, 초과 시 사용자에게 "대기 시간 초과" 알림 + 직접 에이전트 지정 요청)
     - 스킬 매칭 0건 → "적합한 에이전트를 찾지 못했습니다. 에이전트를 직접 지정해주세요." 안내
Output: 매칭된 에이전트에 메시지 도달 (또는 큐잉/실패 안내)
```

→ [에이전트 상태 전이 상세](03-agent-system.md#agentstatus-상태-전이)

#### 채팅 부가 기능

| 기능 | 설명 | 구현 방식 |
|------|------|----------|
| **메시지 검색** | 프로젝트 내 과거 대화 키워드 검색 | `GET /api/chat/:projectId/search?q=키워드` — PostgreSQL `to_tsvector` 전문 검색 또는 `ILIKE` 단순 검색 |
| **@멘션** | 채팅에서 `@에이전트이름`으로 특정 에이전트 태그 | 메시지 파싱 → metadata에 `mentionedAgentIds` 저장 → 해당 에이전트에 알림 이벤트 |
| **파일 참조** | 채팅에서 프로젝트 파일 언급/링크 | 메시지 내 `[file:UUID]` 마커 → 프론트에서 파일 카드로 렌더링, 새 파일 업로드는 기존 파일 API 사용 |
| **메시지 삭제** | 사용자가 보낸 메시지 삭제 (에이전트 메시지 삭제 불가) | `DELETE /api/chat/messages/:id` — sender_type='user'만 허용, 소프트 딜리트(content를 "[삭제된 메시지]"로 대체) |

- 메시지 수정은 지원하지 않음 — 에이전트 응답이 원본 메시지를 기반으로 생성되므로 수정 시 컨텍스트 불일치 발생
- @멘션 시 General Chat에서도 특정 에이전트에 직접 질문 가능 (auto-routing 우회)

### 프로젝트 관리

모든 채팅·작업·파일은 프로젝트 단위로 조직됨.

#### 프로젝트 데이터 모델

```typescript
interface Project {
  id: string
  name: string
  description: string
  status: "planning" | "active" | "paused" | "completed"
  pipelineStep: number | null           // 현재 파이프라인 단계 (1~9), null이면 파이프라인 미사용
  pipelineStepStatus: "in_progress" | "pending_approval" | "revision_requested" | "approved" | null
  // ↓ pipelineStepStatus 상태 전이표 참조
  teams: Team[]             // 프로젝트에 배정된 팀 목록 (파이프라인 Step별 다른 팀 가능)
  tasks: Task[]
  files: ProjectFile[]
  createdAt: Date
  updatedAt: Date
}

interface ProjectFile {
  id: string;
  projectId: string;
  filename: string;
  originalName: string;
  mimeType: string;
  size: number;
  metadata: Record<string, unknown>;  // { extractedText?: string, ... }
  uploadedAt: string;
}
```

#### pipelineStepStatus 상태 전이

| 현재 상태 | → 다음 상태 | 트리거 | 비고 |
|-----------|------------|--------|------|
| null | in_progress | 파이프라인 단계 시작 | 프로젝트 생성 또는 이전 단계 approved |
| in_progress | pending_approval | APPROVAL_GATE / MANUAL_STEP 단계 작업 완료 | Step 1,2,3,7 (APPROVAL_GATE) + Step 8,9 (MANUAL_STEP) |
| in_progress | approved | AUTO_PROCEED 단계 검증 통과 | Step 4,5,6 |
| pending_approval | approved | 사용자 승인 | PATCH /api/projects/:id |
| pending_approval | revision_requested | 사용자 리비전 요청 | 피드백 포함 |
| revision_requested | in_progress | 에이전트 수정 작업 시작 | 자동 전환 |
| approved | in_progress | 다음 단계 진행 | pipeline_step++ |
| approved | null | 최종 단계(9) 완료 | project.status → completed |

#### 프로젝트 등록


| 필드          | 필수       | 설명                      |
| ----------- | -------- | ----------------------- |
| Name        | Yes      | 프로젝트 이름                 |
| Description | Yes      | 프로젝트 설명 (에이전트 매칭에 사용)   |
| Team        | Optional | 에이전트 수동 배정 또는 시스템 자동 제안 |
| Files       | Optional | 레퍼런스 파일 업로드             |


#### 프로젝트 라이프사이클

```
Created → Planning → Active → (Paused ↔ Active) → Completed
   |          |         |                              |
   +-- team   +-- tasks +-- agents working             +-- retrospective
       formed     created    meetings happening             meeting
                             results produced               archive
```

#### 프로젝트 상태 전환 규칙

허용되는 전환만 `PATCH /api/projects/:id`에서 수행 가능. 금지 전환 시 `VALIDATION_ERROR` 반환.
→ [상세 필드 정의 (`manualStepVerification` 등)](06-api.md#프로젝트-엔드포인트)

| From \ To | planning | active | paused | completed |
|-----------|----------|--------|--------|-----------|
| **planning** | - | ✅ 팀 구성 후 | ❌ | ✅ 조기 종료 (작업 없이 아카이브) |
| **active** | ❌ | - | ✅ | ✅ 파이프라인 완료 또는 수동 종료 |
| **paused** | ❌ | ✅ 재개 | - | ✅ 정지 상태에서 직접 종료 |
| **completed** | ❌ | ✅ 재활성화 (출시 후 업데이트) | ❌ | - |

- `planning → active`: 최소 1개 팀 배정 필수 (팀 없으면 `VALIDATION_ERROR`)
- `completed → active`: `pipeline_step`과 `pipeline_step_status`를 NULL로 리셋 (업데이트 워크플로우)
- `completed → paused`: 불허 — 이미 종료된 프로젝트는 재활성화 후 일시정지 가능
- 소프트 딜리트된 프로젝트(`deleted_at IS NOT NULL`)는 상태 전환 불가 → 먼저 복구 필요

→ [API 엔드포인트 상세](06-api.md)

#### 프로젝트 일시 정지 (Paused) 동작

프로젝트 상태가 `paused`로 전환될 때:

| 대상 | 동작 | 비고 |
|------|------|------|
| 진행 중 작업 (`in_progress`) | 현재 LLM 호출 완료까지 허용 → 이후 `pending`으로 되돌림 | 결과 유실 방지 |
| 대기 중 작업 (`pending`, `assigned`) | 상태 유지, 큐에서 실행 차단 | 재개 시 자동 복구 |
| 에이전트 상태 | 해당 프로젝트 작업 중이던 에이전트 → `idle` 복귀 | 다른 프로젝트 작업 가능 |
| 채팅 | 메시지 전송 허용 (사용자 기록용), 에이전트 자동 응답 차단 | 사용자 메모 용도 |
| 스케줄 미팅 | 해당 프로젝트 미팅 일시 정지 (BullMQ cron 트리거 시 프로젝트 status='paused' 체크 → 미팅 시작 차단, meetings.status는 'scheduled' 유지) | 재개 시 스케줄 복원 (다음 cron 주기부터 정상 트리거) |
| 파이프라인 | `pipeline_step_status` 유지, 진행 차단 | 재개 시 이어서 진행 |

**BullMQ cron 미팅 트리거 시 Paused 프로젝트 체크 로직**:

```
BullMQ cron job (meeting-scheduler 큐): scheduledMeetingTrigger (매 분 실행)

1. 현재 시각 기준 시작 예정 미팅 조회:
   SELECT m.* FROM meetings m
   JOIN projects p ON m.project_id = p.id
   WHERE m.status = 'scheduled'
     AND m.scheduled_at <= NOW()  -- meetings.scheduled_at: DB 스키마 참조 (05-database.md)

2. 각 미팅에 대해:
   IF project.status == 'paused':
     → 미팅 시작 차단 (meetings.status = 'scheduled' 유지)
     → task_events에 'meeting_skipped_paused' 이벤트 기록
     → 로그: "프로젝트 일시정지 상태로 미팅 #{meetingId} 건너뜀"
     → 다음 cron 주기에 다시 체크 (재개될 때까지 반복)
     CONTINUE

   IF project.status == 'active':
     → 미팅 정상 시작 (meetings.status → 'in_progress')
     → 참여 에이전트 상태 → 'meeting'
```

- paused 상태에서 cron이 반복 트리거되어도 미팅을 시작하지 않고 `scheduled` 상태를 유지
- 프로젝트가 `active`로 재개되면 다음 cron 주기(1분 이내)에 자동으로 미팅 시작

- 재개 (`paused` → `active`): 보류된 작업 자동 재개, 미팅 스케줄 복원, 에이전트 재배정

#### 프로젝트 채팅 구조

```
Project: "E-Commerce App"
├── General Chat (팀 전체 에이전트)
├── Direct: Developer Kim
├── Direct: Designer Park
└── Direct: Planner Lee
```

#### 프로젝트 내 에이전트 컨텍스트


| 컨텍스트          | 설명                 |
| ------------- | ------------------ |
| Project Files | 프로젝트에 등록된 전체 파일    |
| Task History  | 완료 및 진행 중인 전체 작업   |
| Previous Chat | 해당 프로젝트 내 전체 대화 이력 |
| Team Info     | 팀 구성원, 역할, 스킬      |
| Meeting Notes | 과거 미팅 요약           |

#### 프로젝트 파일 → LLM 컨텍스트 주입 전략

에이전트가 작업 수행 시 프로젝트 파일을 LLM 컨텍스트에 포함하는 방법:

| 파일 유형 | 주입 방식 | 비고 |
|-----------|----------|------|
| 텍스트 (`.txt`, `.md`, `.json`, `.csv`) | 원문 삽입 (토큰 예산 내) | 가장 유용, 우선 주입 |
| 코드 (`.ts`, `.js`, `.py` 등) | 원문 삽입 (토큰 예산 내) | 관련 파일만 선별 |
| PDF | 텍스트 추출 후 삽입 | 서버에서 `pdf-parse` 라이브러리로 사전 추출 (파일 업로드 시점에 비동기 처리). 추출된 텍스트는 project_files.metadata JSONB의 `extractedText` 필드에 캐싱 (최대 50,000자, 초과 시 truncate). 추출 실패 시 파일명만 참조 + Pino 경고 로그 |
| 이미지 (`.png`, `.jpg`, `.webp`) | 파일명 + 설명 메타데이터만 참조 | 비전 모델 미사용 (비용 절감), 향후 확장 가능 |
| ZIP / 바이너리 | 파일명만 참조 | 내용 주입 불가 |

- **토큰 예산**: 모델 컨텍스트 윈도우의 **20% 이내** (대화 이력 30% + 시스템 프롬프트 15% + 작업 컨텍스트 15% + 파일 20% + 여유 20%)
- **파일 우선순위**: 작업 설명에 언급된 파일 > 최근 업로드 파일 > 나머지 (토큰 예산 초과 시 우선순위 낮은 파일 제외)
- **대형 파일 처리**: 단일 파일이 파일 예산의 50%를 초과하면 앞부분만 삽입 + `[truncated — 전체 파일은 [file:UUID] 참조]` 표시
- **주입 시점**: 작업 배정 시 1회 준비 (매 LLM 호출마다 재계산하지 않음, 작업 중 파일 추가 시 다음 호출에 반영)


### 작업 시스템

#### 작업 데이터 모델

```typescript
interface Task {
  id: string
  projectId: string
  title: string
  description: string
  status: "pending" | "assigned" | "in_progress" | "review" | "completed" | "failed"
  assignedAgent: Agent | null
  createdBy: "user" | "agent"     // 사용자 생성 또는 에이전트 분해
  parentTaskId: string | null      // 서브태스크용
  depth: number                    // 서브태스크 깊이 (0=루트, 최대 3)
  complexity: "simple" | "complex" // 타임아웃 결정 기준 — 비서 에이전트가 작업 생성 시 자동 판정 (서브태스크 필요 또는 다중 스킬 요구 → complex, 그 외 → simple, 사용자 수동 지정도 가능)
  result: TaskResult | null
  errorCount: number               // 연속 실패 횟수
  lastError: string | null         // 마지막 에러 메시지
  // 의존성은 task_dependencies 테이블로 관리 → 05-database.md 참조
  history: TaskEvent[]             // 실행 로그 전체
  createdAt: Date
  completedAt: Date | null
}

interface TaskEvent {
  id: string;
  taskId: string;
  agentId: string;
  eventType: "created" | "assigned" | "started" | "progress" | "review" | "completed" | "failed" | "cancelled";
  data: Record<string, unknown>;  // { progress?: number, message?: string, ... }
  createdAt: string;
}

// 작업 결과 구조
interface TaskResult {
  summary: string;                     // 작업 결과 요약 텍스트
  artifacts?: string[];                // 생성된 산출물 (파일 경로, URL 등)
  metadata?: Record<string, unknown>;  // 작업 유형별 추가 데이터 (코드 diff, 리서치 출처 등)
}
```

→ [tasks 테이블 상세](05-database.md#tasks-테이블)

#### 작업 흐름

```
1. 사용자 채팅 메시지 (또는 에이전트가 서브태스크 생성)
2. 작업 생성 ("pending")
3. 에이전트 배정 (수동 또는 자동 라우팅)
   → 에이전트 캐릭터 작업 애니메이션 시작
4. 에이전트 작업 수행 ("in_progress")
   → 채팅에 진행 업데이트 표시
5. 리뷰 필요 시: 피어 리뷰 요청 ("review")
   → 2D 오피스에서 미팅 애니메이션
6. 작업 완료 ("completed")
   → 결과를 채팅에 게시
   → 에이전트 캐릭터 idle 복귀
7. 작업 결과를 프로젝트 이력에 저장
```

#### 작업 상태 전환 규칙

허용되는 전환만 서비스 레이어에서 수행 가능. 금지 전환 시 `VALIDATION_ERROR` 반환.

| From \ To | pending | assigned | in_progress | review | completed | failed |
|-----------|---------|----------|-------------|--------|-----------|--------|
| **pending** | - | ✅ 에이전트 배정 | ❌ | ❌ | ❌ | ✅ 프로젝트 취소 |
| **assigned** | ✅ 에이전트 해제/삭제 | - | ✅ 에이전트 작업 시작 | ❌ | ❌ | ✅ 에이전트 offline |
| **in_progress** | ✅ 프로젝트 일시정지 | ❌ | - | ✅ 리뷰 요청 | ✅ 작업 완료 | ✅ 에러/타임아웃 |
| **review** | ❌ | ❌ | ✅ 리뷰 피드백 반영 | - | ✅ 리뷰 통과 | ✅ 리뷰 중 에러 |
| **completed** | ❌ | ❌ | ❌ | ❌ | - | ❌ |
| **failed** | ✅ 재시도/위임 | ❌ | ❌ | ❌ | ❌ | - |

- `pending → assigned`: 에이전트 매칭 후 `SELECT FOR UPDATE SKIP LOCKED`로 원자적 배정
- `assigned → pending`: 에이전트 삭제/offline 시 자동 롤백 (재배정 대기)
- `in_progress → pending`: 프로젝트 일시정지 시 자동 롤백 (`task_events`에 `paused` 기록)
- `failed → pending`: 사용자 재시도 또는 위임 시 (`error_count` 유지, 위임 시 0 리셋)
- `completed`는 최종 상태 — 어떤 상태로도 되돌릴 수 없음 (새 작업 생성으로 대체)
- `failed`에서 직접 `assigned`/`in_progress` 전환 불가 — 반드시 `pending` 거쳐야 함

#### 작업 의존성 순환 참조 검사

서브태스크 생성 및 `dependsOn` 설정 시, 의존 그래프에 사이클이 발생하지 않도록 DFS 기반 순환 참조 검사를 수행:

```
함수: detectCycle(taskId, newDependencyId)
입력: taskId (현재 작업), newDependencyId (추가할 의존 대상)
출력: boolean (true=사이클 발견, false=안전)

  MAX_DEPTH = 10          // 탐색 깊이 제한 (서브태스크 최대 3 + 여유)
  TIMEOUT_MS = 5000       // 탐색 타임아웃 (5초)

  1. 시작 시각 기록
  2. visited = Set()       // 방문한 노드 집합
  3. stack = [newDependencyId]  // DFS 탐색 스택
  4. depth = 0

  WHILE stack이 비어있지 않음:
    IF (현재 시각 - 시작 시각) > TIMEOUT_MS:
      → 타임아웃 — 안전 측으로 판단하여 의존성 추가 거부 + 로그 기록
      RETURN true

    current = stack.pop()
    depth++

    IF depth > MAX_DEPTH:
      → 깊이 초과 — 의존성 추가 거부 + 사용자 알림
      RETURN true

    IF current == taskId:
      → 사이클 발견!
      RETURN true

    IF current IN visited:
      CONTINUE

    visited.add(current)

    // current의 모든 의존 대상을 스택에 추가
    dependencies = getDependencies(current)  // DB 조회: parentTaskId + dependsOn
    FOR EACH dep IN dependencies:
      stack.push(dep)

  RETURN false  // 사이클 없음
```

**적용 시점**: 서브태스크 생성(`parentTaskId` 설정) 및 DevTodoItem `dependsOn` 설정 시 호출. 사이클 감지 시 `VALIDATION_ERROR("순환 의존성이 감지되었습니다: {경로}")` 반환.

→ [교착 감지 상세](03-agent-system.md#에이전트-자율-동작-제한)

→ [tasks 테이블 상세](05-database.md#tasks-테이블)

#### 작업 진행률 추적

| 방식 | 산출 기준 | 비고 |
|------|----------|------|
| 서브태스크 기반 | `완료된 서브태스크 / 전체 서브태스크 × 100` | 서브태스크가 있는 작업 |
| 에이전트 보고 | 에이전트가 `task:progress` 이벤트로 0-100 직접 보고 | 서브태스크 없는 단일 작업 |
| 단계 기반 | 작업 상태 매핑: pending=0, assigned=10, in_progress=50, review=80, completed=100 | 진행률 미보고 시 폴백 |

- `task_events`의 `progress` 이벤트 data: `{ "progress": 65, "message": "API 엔드포인트 3/5 완료" }`
- 대시보드 진행률 바는 위 3가지 방식을 우선순위 순으로 적용 (서브태스크 > 에이전트 보고 > 단계 기반)
- **서버 사이드 진행률 검증**: 에이전트가 `task:progress` 이벤트를 보고할 때, 서버에서 반드시 값을 `Math.max(0, Math.min(100, progress))`로 클램핑. 범위 밖 값(음수, 100 초과)은 클램핑 후 경고 로그 기록 (`warn: "progress value clamped: {original} → {clamped}"`). 정수가 아닌 값은 `Math.round()`로 반올림 처리

#### 작업 가시성


| 뷰            | 사용자에게 보이는 것                     |
| ------------ | ------------------------------- |
| Chat         | 실시간 진행 업데이트, 최종 결과              |
| 2D Office    | 에이전트 캐릭터 작업/미팅 애니메이션            |
| Dashboard    | 작업 카드 (상태, 진행률, 배정 에이전트)        |
| Task History | 전체 타임라인: 생성 → 배정 → 작업 → 리뷰 → 완료 |

#### 작업 이벤트 이력 아카이빙

`task_events` 테이블은 모든 작업의 실행 로그를 저장하여 빠르게 증가함. `llm_call_logs`의 10일 자동 삭제와 유사한 연령 기반 아카이빙 전략 적용:

| 대상 | 보존 기간 | 아카이빙 방식 | 비고 |
|------|----------|------------|------|
| 활성 프로젝트 이벤트 | 무제한 | 보존 | `project.status` = active/planning/paused |
| 완료 프로젝트 이벤트 | 30일 | 30일 경과 후 자동 삭제 | `project.status` = completed 기준 |
| `progress` 유형 이벤트 | 7일 | 7일 경과 후 자동 삭제 | 진행률 이벤트는 완료 후 가치 낮음 |
| `status_changed` 유형 이벤트 | 90일 | 90일 경과 후 자동 삭제 | 감사 추적용으로 더 길게 보존 |

- **삭제 방식**: BullMQ cron job (매일 03:00 UTC 실행), `DELETE FROM task_events WHERE ... AND created_at < NOW() - INTERVAL '{days} days'`
- **삭제 전 백업**: 선택적 — 프로젝트 설정에서 `archiveEvents: true` 시 삭제 전 JSON 파일로 프로젝트 파일 저장소에 내보내기
- **즉시 삭제 제외**: `manual_step_verified`, `error` 유형 이벤트는 기간과 무관하게 프로젝트 삭제 시까지 보존 (중요 감사 기록)


### 워크스페이스 통합 (실시간 동기화)

```
+--Chat Input------+     +--2D Office Canvas--------+
| User types msg    |     | Characters animate based  |
| Agent responds    |     | on real-time agent status  |
| Task updates flow |     | Meetings visible           |
| Results appear    |     | Walking, working, talking  |
+------||-----------+     +----------||----------------+
       ||                           ||
       vv                           vv
+--Shared State (Real-Time)--------------------+
| - Agent statuses                              |
| - Active tasks + progress                     |
| - Meeting schedules                           |
| - Project context                             |
| - Chat messages                               |
+------||---------||---------------------------+
       ||         ||
       vv         vv
+--Dashboard---+  +--Task History-----------+
| Agent cards   |  | Per-project task list    |
| Metrics       |  | Execution logs          |
| Alerts        |  | Results + artifacts     |
| Team overview |  | Performance analytics   |
+---------------+  +-------------------------+
```

#### 실시간 동기화 규칙


| 이벤트     | Chat 업데이트    | Canvas 업데이트   | Dashboard 업데이트 |
| ------- | ------------ | ------------- | -------------- |
| 작업 배정   | "X에게 배정됨"    | X 작업 애니메이션 시작 | X 카드에 새 작업 표시  |
| 작업 진행   | 진행 메시지       | (변화 없음)       | 진행률 바 업데이트     |
| 미팅 시작   | "미팅 시작됨"     | 캐릭터들 회의실 이동   | 미팅 인디케이터       |
| 미팅 대기   | "회의실 대기 중 (N/M)" | 대기 에이전트 회의실 앞 대기 애니메이션 | 대기열 카운트 표시 |
| 미팅 종료   | 미팅 요약 게시     | 캐릭터들 책상 복귀    | 미팅 로그 추가       |
| 작업 완료   | 결과 게시        | X idle 복귀     | X 카드 완료 표시     |
| 에이전트 에러 | 에러 메시지       | X 에러 애니메이션    | 알림 배지 증가       |
| 스킬 레벨업  | "X가 Y 스킬 향상" | 축하 애니메이션      | 스킬 바 성장        |

**회의실 대기열 타임아웃**: 회의실이 모두 사용 중일 때 미팅이 대기열에 등록되며, 최대 대기 시간은 **15분**. 15분 초과 시 미팅을 `cancelled`로 전환하고 사용자에게 "회의실 대기 시간이 초과되었습니다. 현재 미팅 종료 후 재시도하거나, 미팅 없이 비동기 작업으로 전환하시겠습니까?" 알림 표시. → [회의실 관리 상세](03-agent-system.md#회의실-관리)


#### 프론트엔드 상태 관리 (Zustand 스토어)

| 스토어 | 관리 상태 | 갱신 방식 |
|--------|----------|----------|
| `useAgentStore` | 에이전트 목록, 상태, 스킬, 현재 작업 | WebSocket (`agent:*` 이벤트) |
| `useProjectStore` | 프로젝트 목록, 활성 프로젝트, 파일 목록 | REST API + WebSocket |
| `useTaskStore` | 작업 목록, 진행률, 이벤트 이력 | WebSocket (`task:*` 이벤트) |
| `useChatStore` | 채팅 메시지, 타이핑 상태, 활성 채팅 대상 | WebSocket (`chat:*` 이벤트) |
| `useOfficeStore` | 캐릭터 위치, 애니메이션 상태, 회의실 점유 | `useAgentStore` subscribe → 상태 변경 시 캔버스 파생 상태 재계산 (Zustand `subscribe` API) |
| `useMeetingStore` | 미팅 목록, 실시간 transcript, 결정사항 | WebSocket (`meeting:*` 이벤트) |
| `useTeamStore` | 팀 목록, 멤버 구성, 리드 정보 | WebSocket (`team:*` 이벤트) + REST |
| `useBudgetStore` | 예산 설정, 오늘 사용량, 잔여 예산 | WebSocket (`budget:*`) + REST |
| `useSystemStore` | 연결 상태, 큐 상태, 프로바이더 상태 | WebSocket (`system:*`, `queue:*`, `provider:*`) |
| `useAuthStore` | JWT 토큰, 인증 상태 | 로그인/만료 시 갱신 |

- 모든 실시간 스토어는 WebSocket 이벤트로 자동 갱신 (폴링 없음)
- 초기 데이터는 앱 시작 시 `GET /api/system/bootstrap` 단일 호출로 일괄 로드 → WebSocket 이벤트로 증분 업데이트
- **이벤트 순서 보장**: WebSocket 이벤트는 네트워크 상태에 따라 순서가 뒤바뀔 수 있음. 각 이벤트에 단조 증가하는 `sequence` 번호를 포함하여 클라이언트에서 순서 검증:
  - 서버: 이벤트 발행 시 Redis INCR로 `event_seq:{entityType}:{entityId}` 생성 → 이벤트 payload에 `seq` 필드 포함
  - 클라이언트: 수신한 `seq`가 현재 저장된 `lastSeq`보다 작으면 무시 (stale 이벤트 드롭)
  - 재연결 시: bootstrap 재호출로 전체 상태 동기화 (시퀀스 갭 자동 복구)

#### 초기 로드 API (`GET /api/system/bootstrap`)

→ [API 엔드포인트 상세](06-api.md)

앱 시작 시 모든 Zustand 스토어를 한 번에 hydrate하기 위한 배치 응답:

```json
{
  "agents": [],           // 전체 에이전트 목록 (스킬, 현재 작업 포함)
  "projects": [],         // 전체 프로젝트 목록 (요약)
  "teams": [],            // 전체 팀 목록 (멤버, 리드, 미팅 스케줄 포함) — useTeamStore hydrate
  "activeProject": null,  // 마지막 활성 프로젝트 상세 (작업, 팀 포함)
                          // 결정 기준: 가장 최근 updated_at인 status='active' 프로젝트
                          // active 프로젝트 없으면 null
  "activeMeetings": [],   // 현재 진행 중인 미팅 목록 (status='in_progress')
                          // 앱 로드 시 캔버스에서 회의실 애니메이션 즉시 표시
  "budget": {},           // 예산 설정 + 오늘 사용량
  "providers": [],        // LLM 프로바이더 연결 상태
                          // 각 항목: { provider: string, isEnabled: boolean, isConnected: boolean,
                          //   keyConfigured: boolean, keyMasked: string | null,
                          //   rpmLimit: number | null, tpmLimit: number | null,
                          //   maxConcurrent: number, internalRatio: number }
                          // isConnected: 주기적 헬스체크 캐시값 (60초 간격 ping 테스트, Redis에 캐시)
                          //   bootstrap 요청 시 실시간 테스트 안 함 → 초기 로딩 지연 없음
  "queue": {},            // BullMQ 큐 현황
  "officeLayout": {}      // 오피스 레이아웃 (desks, meetingRooms, furniture)
                          // 서버 메모리 캐시에서 제공 (office-layout.json 원본)
                          // 클라이언트 PixiJS 캔버스 초기 렌더링에 사용
}
```

- 개별 API 호출 N회 → 1회로 줄여 초기 로딩 시간 최소화
- WebSocket 연결 후 이 데이터를 기반으로 증분 업데이트 수신

### 코어 워크플로우: 신규 프로젝트 파이프라인 (아이디어 → 런칭)

사용자가 비서 에이전트에게 요청을 보내면 시작되는 9단계 파이프라인.
예: "빠르게 수익화할 수 있는 아이템 리서치해줘"

#### 파이프라인 흐름

```
아이디어 → 시장조사 → 기획 → MVP 개발 → Alpha 테스트
→ Beta 테스트 → 마케팅 준비 → 런칭 → 운영/개선
```

#### 실행 규칙


| 규칙            | 설명                                           |
| ------------- | -------------------------------------------- |
| 순차 실행         | 단계는 반드시 순차적으로 진행, 병렬 실행 금지                   |
| APPROVAL_GATE | Step 1,2,3,7 — 사용자 승인 전까지 다음 단계 진행 차단        |
| AUTO_PROCEED  | Step 4,5,6 — 승인 없이 자동 진행 (완료 판정 기준 충족 시) |
| MANUAL_STEP   | Step 8,9 — AI가 가이드 생성, 사용자가 직접 실행            |
| REVISION      | "revision_requested" 시 피드백 반영 후 재작업 (무제한 반복) |


#### Step 1: 아이디어 발굴 (Ideation) ★ APPROVAL_GATE

- **담당**: Researcher Agent (자동) 또는 사용자 지정 팀
- **작업**: 브레인스토밍, 시장 트렌드 분석, 고객 피드백 수집, 내부 제안, 경쟁사 분석, 기술 동향 리서치
- → 결과 제출 → 사용자 결정 대기
- → "approved" → Step 2 / "revision_requested" → 피드백 반영 후 재제출

#### Step 2: 시장 조사 & 검증 (Market Research) ★ APPROVAL_GATE

- **담당**: Researcher Agent (자동) 또는 사용자 지정 팀
- **작업**: 타겟 고객 정의, 시장 규모 분석, 경쟁 환경 분석, 고객 인터뷰/설문
- **핵심 질문**: "이 문제를 겪는 사람이 충분한가?"
- → 결과 제출 → 사용자 결정 대기
- → "approved" → Step 3 / "revision_requested" → 피드백 반영 후 재제출

#### Step 3: 기획 & 전략 수립 (Planning & Strategy) ★ APPROVAL_GATE

- **담당**: Planner Agent (자동) 또는 사용자 지정 팀
- **작업**: 비즈니스 모델 설계 (수익 구조, 가격 정책), PRD 작성, 로드맵/일정/예산 수립, KPI/성공 지표 정의
- → 결과 제출 → 사용자 결정 대기
- → "approved" → Step 4 / "revision_requested" → 피드백 반영 후 재제출

#### Step 4: 프로토타입 & MVP 개발 (AUTO_PROCEED)

- **담당**: Developer Agent (자동) 또는 사용자 지정 팀
- **작업**: 와이어프레임 → 디자인 목업 → 프로토타입 → MVP 빌드
- 핵심 기능에만 집중, 빠르게 만들어서 테스트
- **실행 방식**: 코드 작업은 개발 오케스트레이터에 위임 (아래 "런타임 ↔ 개발 오케스트레이터 연동" 참조)
- **완료 판정**: 모든 서브태스크 completed + 검증 게이트 통과 (빌드 성공, 린트 통과, 테스트 통과)
- → 결과 제출 → 자동으로 Step 5 진행

#### Step 5: Alpha 테스트 (AUTO_PROCEED)

- **담당**: Reviewer Agent (자동) 또는 사용자 지정 팀
- **작업**: QA, 버그 수정, 성능 테스트, 내부 사용성 테스트
- **완료 판정**: 테스트 리포트 생성 + critical 버그 0건 + 모든 수정 작업 completed
- → 결과 제출 → 자동으로 Step 6 진행

#### Step 6: Beta 테스트 (AUTO_PROCEED)

- **담당**: Reviewer Agent + Researcher Agent (자동) 또는 사용자 지정 팀
- **작업**: 소수 실제 사용자에게 공개, 피드백 수집 → 개선 반복, A/B 테스트 최적화
- **완료 판정**: 피드백 분석 리포트 생성 + 주요 개선사항 반영 완료 + 최종 QA 통과
- → 결과 제출 → 자동으로 Step 7 진행

#### Step 7: 마케팅 & 런칭 준비 (Go-to-Market) ★ APPROVAL_GATE + REVISION_LOOP

- **담당**: Planner Agent + Designer Agent (자동) 또는 사용자 지정 팀
- **작업**: 마케팅 전략 수립 (채널, 메시지, 타겟), 랜딩 페이지/홍보 자료 제작, 사전 예약/대기자 모집, 고객 지원 체계 구축
- → 결과 제출 → 사용자 리뷰
- → "revision_requested" → 수정 후 재제출 (사용자 만족까지 반복)
- → "approved" → Step 8-9 가이드 생성

#### Step 8: 런칭 (Launch) ★ MANUAL_STEP

- AI가 **실행하지 않음**. 상세 가이드 생성:
  - 공식 출시 절차 (소프트 런칭 → 풀 런칭)
  - PR, SNS, 광고 집행 체크리스트
  - 초기 사용자 온보딩 절차
- → 가이드를 사용자에게 전달 → 사용자가 직접 실행

#### Step 9: 운영 & 성장 (Operations & Growth) ★ MANUAL_STEP

- AI가 **실행하지 않음**. 상세 가이드 생성:
  - 데이터 모니터링 셋업 (DAU, 전환율, 이탈률)
  - 사용자 피드백 수집 및 개선 프로세스
  - 스케일업 계획 (확장, 신규 기능 추가)
- → 가이드를 사용자에게 전달 → 사용자가 직접 실행

#### 파이프라인 완료 및 상태 전환

| 시점 | pipeline_step | pipeline_step_status | status | 비고 |
|------|---------------|---------------------|--------|------|
| Step 9 가이드 전달 완료 | 9 | `approved` | `active` → `completed` | 프로젝트 status 자동 전환 |
| 출시 후 업데이트 요청 시 | NULL | NULL | `completed` → `active` | 파이프라인 미사용, 업데이트 워크플로우 진입 |
| 업데이트 워크플로우 완료 | NULL | NULL | `active` 유지 | 운영 중 상태 유지 |

- Step 9 완료 → `pipeline_step_status='approved'` + `status='completed'` + Retrospective 미팅 자동 트리거
- 출시 후 업데이트 시 파이프라인 Step을 재사용하지 않음 (Step 4~6 로직만 참조, `pipeline_step`은 NULL 유지)
- 사용자가 명시적으로 "새 파이프라인 시작"을 요청하면 `pipeline_step=1`로 재설정 가능

#### 파이프라인 엣지 케이스

##### 프로젝트 취소 (Cancel)

`paused`와 별개로 프로젝트를 완전히 중단하는 워크플로우:

```
사용자: "이 프로젝트 취소해줘"
  → 진행 중 LLM 호출 완료 대기 (paused와 동일)
  → 모든 active 작업 → 'failed' (reason: "project_cancelled")
  → 에이전트 idle 복귀
  → 프로젝트 status → 'completed' (pipeline_step_status → NULL)
  → Retrospective 미팅은 트리거하지 않음
  → 사용자에게 "프로젝트가 취소되었습니다. 채팅 이력과 파일은 보존됩니다." 안내
```

- 취소된 프로젝트는 `completed` 상태로 아카이브 (별도 `cancelled` 상태 불필요)
- 취소 후 재활성화: `PATCH /api/projects/:id { status: "active" }` → 기존 작업은 failed 유지, 새 작업부터 시작

##### Step 8-9 (MANUAL_STEP) 완료 표시

사용자가 가이드를 받고 직접 실행한 후 완료를 표시하는 메커니즘:

```
Step 8-9 가이드 전달 → pipeline_step_status = 'pending_approval'
사용자: "Step 8 완료했어" 또는 채팅으로 확인
  → PATCH /api/projects/:id { pipelineStepStatus: "approved" }
  → Step 8 → Step 9 자동 진행 (또는 Step 9 → 프로젝트 완료)
```

- MANUAL_STEP에서도 APPROVAL_GATE와 동일한 API (`pipelineStepStatus: "approved"`) 사용
- 차이점: MANUAL_STEP은 AI 산출물 리뷰가 아니라 사용자 실행 확인

##### MANUAL_STEP 완료 검증 메커니즘

MANUAL_STEP(Step 8, 9)은 사용자가 직접 실행하는 단계이므로, 단순 "완료" 선언만으로는 불충분. 검증 증거(evidence)를 요구하여 실제 실행 여부를 확인:

```typescript
interface ManualStepVerification {
  stepNumber: 8 | 9;
  completedAt: Date;
  evidence: ManualStepEvidence;       // 필수 — 최소 1개 증거 제출
  checklist: ChecklistItem[];          // 가이드에서 생성된 체크리스트
  userNote?: string;                   // 사용자 메모 (선택)
}

interface ManualStepEvidence {
  type: "screenshot" | "url" | "text" | "file";
  value: string;                       // 스크린샷 파일 UUID, URL, 텍스트, 또는 업로드 파일 UUID
  description: string;                 // 증거 설명 ("랜딩 페이지 배포 완료 스크린샷" 등)
}

interface ChecklistItem {
  id: string;
  label: string;                       // 가이드에서 생성된 항목 ("DNS 설정 완료" 등)
  checked: boolean;                    // 사용자가 체크
}
```

**완료 승인 API 확장**:

```
PATCH /api/projects/:id
Body: {
  pipelineStepStatus: "approved",
  manualStepVerification: {
    evidence: [{ type: "url", value: "https://example.com", description: "런칭 사이트 URL" }],
    checklist: [{ id: "1", label: "DNS 설정", checked: true }, ...],
    userNote: "소프트 런칭 완료"
  }
}
```

**검증 규칙**:
- `evidence` 배열이 비어있으면 `VALIDATION_ERROR` 반환 ("최소 1개의 완료 증거를 제출해주세요")
- `checklist` 항목 중 미체크 항목이 있으면 경고 알림 표시 (차단하지는 않음 — 사용자 판단 존중)
- 제출된 증거는 `task_events`에 `manual_step_verified` 이벤트로 기록
  - 저장 위치: `task_events.data` JSONB에 evidence 배열 + checklist 배열을 인라인 저장
  - 증거가 파일인 경우 (type="screenshot"|"file"): `project_files` 테이블에 별도 저장, value에는 파일 UUID만 참조
  - 증거가 URL/텍스트인 경우: `task_events.data`에 직접 저장 (외부 테이블 참조 없음)
- 증거 파일은 프로젝트 파일 저장소에 보존 (아카이브용)

##### Revision Loop 최대 반복 횟수

- **REVISION_LOOP 최대 반복**: 하드 리밋 없음 (의도적 설계)
- 이유: 사용자 만족은 주관적이며, 비용 상한(예산 시스템)으로 자연 제한됨. 하드 리밋을 두면 사용자가 불만족 상태에서 강제 승인해야 하는 UX 문제 발생
- 대신 **단계적 알림 제공**:
  - 5회 반복: "이 단계에서 5회 수정이 진행되었습니다. 요구사항을 재정리하시겠습니까?" 안내
  - 10회 반복: "반복 수정이 많습니다. 에이전트 변경 또는 접근 방식 재검토를 권장합니다." 강조 알림
  - 15회 이상: 매 5회마다 반복 알림 + 누적 비용 표시 ("이 단계에서 {N}회 수정, 누적 비용: ${cost}")
- **하드 리밋을 두지 않는 이유**: ① 예산 상한이 실질적 제한 역할 수행 ② 사용자가 예산 내에서 만족할 때까지 수정하는 것이 제품 목표 ③ 강제 중단보다 정보 제공(비용, 횟수)이 더 나은 UX
- 예산 100% 도달 시 자동 중단되므로 무한 루프 방지는 예산 시스템이 담당

##### 파이프라인 중 에이전트 삭제

| 상황 | 처리 | 비고 |
|------|------|------|
| 해당 Step 담당 에이전트 삭제 | 작업을 `pending`으로 되돌림 → 비서 에이전트가 대체 에이전트 자동 매칭 | 매칭 실패 시 사용자 알림 |
| 팀 리드 삭제 | 팀 리드 부재 처리(기존 규칙) + 파이프라인은 임시 리드가 계속 진행 | 리드 부재 시 파이프라인 일시 정지 |
| Secretary 삭제 (파이프라인 중) | 파이프라인 자체는 영향 없음 (이미 배정된 에이전트가 수행) | 신규 라우팅만 불가 |

**비서 에이전트 오프라인 시 캐시 기반 폴백**: 비서 에이전트가 오프라인/삭제 상태에서 신규 라우팅 요청이 들어올 경우, 키워드 폴백 외에 추가 폴백 계층으로 **최근 성공 라우팅 캐시**를 활용:

- Redis에 최근 라우팅 결과를 캐시: `routing_cache:{projectId}:{intentKeywords}` → `{ agentId, confidence, timestamp }` (TTL 24시간)
- 비서 에이전트 오프라인 시 폴백 순서: ① 키워드 폴백 라우팅 → ② 라우팅 캐시에서 유사 의도 매칭 → ③ 사용자에게 직접 지정 요청
- 캐시 매칭은 메시지의 주요 키워드를 추출하여 기존 캐시 키와 비교 (단순 문자열 매칭, LLM 미사용)
- 캐시 히트 시 사용자에게 "비서 에이전트가 오프라인입니다. 이전 라우팅 기록을 기반으로 {에이전트명}에 배정합니다." 알림

#### 런타임 ↔ 개발 오케스트레이터 연동

런타임 에이전트는 LLM API 호출로 텍스트(계획, 분석, 코드 초안)를 생성하는 존재. 파일시스템 접근이나 빌드/테스트 실행 기능은 없음.

코드 실행이 필요한 작업(Step 4~6 등)에서의 역할 분담:

| 역할 | 담당 | 수단 |
|------|------|------|
| 작업 분해, 요구사항 정의 | 런타임 에이전트 | LLM API (텍스트 생성) |
| 코드 작성, 파일 R/W | 개발 오케스트레이터 | Claude Code CLI + LLM API |
| 빌드, 린트, 테스트 실행 | 개발 오케스트레이터 | CLI Hooks + 검증 게이트 |
| 결과 리뷰, 사용자 보고 | 런타임 에이전트 | 채팅 메시지 |

```
[런타임 에이전트]                    [개발 오케스트레이터]
     │                                     │
     │  1. 작업을 TODO 형식으로 분해            │
     │─────────────────────────────────────→│
     │                                     │  2. TODO → 작업 큐 등록
     │                                     │  3. CLI 디스패치 → 코드 작성
     │                                     │  4. 검증 게이트 (빌드/린트/테스트)
     │  5. 검증 결과 반환                      │
     │←─────────────────────────────────────│
     │  6. 사용자에게 결과 보고 (채팅)            │
```

- 텍스트 전용 작업 (리서치, 기획, 분석): 런타임 에이전트가 직접 LLM 호출로 완료
- 코드 실행 작업 (개발, 테스트, 빌드): 런타임 에이전트가 TODO 생성 → 개발 오케스트레이터가 실행 → 결과 반환

#### 연동 메커니즘 상세

##### 트리거 방식

런타임 에이전트가 코드 실행이 필요한 작업을 감지하면 BullMQ `dev-tasks` 큐에 작업을 등록:

```typescript
// 런타임 → 개발 오케스트레이터 작업 등록
interface DevTaskPayload {
  taskId: string;            // 런타임 tasks 테이블의 작업 ID (결과 연결용)
  projectId: string;
  type: "code_gen" | "test" | "build" | "lint" | "refactor";
  todo: DevTodoItem[];       // 아래 TODO 스키마
  context: {
    relatedFiles: string[];  // codemap 기반 관련 파일 경로
    requirements: string;    // 런타임 에이전트가 정리한 요구사항 텍스트
    previousAttempt?: {      // 재시도 시 이전 실패 정보
      error: string;
      approach: string;
    };
  };
  priority: 1 | 2 | 3 | 4;  // 런타임 큐 우선순위와 동일
  callbackQueue: "dev-results";  // 결과 반환 큐 이름
}

interface DevTodoItem {
  id: string;
  title: string;
  description: string;       // 자기완결형 — 구현에 필요한 모든 스펙 포함
  files: string[];           // 수정/생성 대상 파일
  dependsOn: string[];       // 다른 DevTodoItem.id (순서 의존성)
                             // DB task_dependencies 테이블과의 관계:
                             //   DevTodoItem.dependsOn은 개발 오케스트레이터 내부의 TODO 항목 간 순서 제어
                             //   task_dependencies는 런타임 작업(tasks 테이블) 간 실행 순서 의존성
                             //   즉, DevTodoItem은 단일 런타임 작업 내부의 세부 단계이고,
                             //   task_dependencies는 런타임 작업 간 관계 (서로 다른 레벨의 의존성)
  complexity: "simple" | "complex";
  changes: string[];         // 세부 변경 항목 체크리스트 (진행률 추적용)
  verification: string;      // 검증 방법 설명 (테스트 명령어, 확인 기준 등)
}
```

##### 결과 반환

개발 오케스트레이터가 작업 완료/실패 시 `dev-results` 큐에 결과 등록:

```typescript
interface DevResultPayload {
  taskId: string;            // 원본 런타임 작업 ID (DevTaskPayload.taskId와 매칭)
  status: "completed" | "failed" | "partial";  // partial = 일부 TODO만 완료
  results: DevTodoResult[];  // TODO 항목별 개별 결과
  tokenUsage: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    totalCost: number;       // USD 기준 비용
  };
  logs: string;              // stdout/stderr 수집 내용
  duration: number;          // 실행 시간 (ms)
}

interface DevTodoResult {
  todoId: string;
  status: "pass" | "fail" | "skip";
  summary: string;           // 변경사항 요약
  filesChanged: string[];    // 실제 변경된 파일 목록
  buildResult: { success: boolean; errors?: string[] };
  lintResult: { success: boolean; warnings?: string[] };
  testResult: { success: boolean; passed: number; failed: number; skipped: number };
  error?: string;            // 실패 시 에러 메시지
}
```

##### 진행률 보고

개발 오케스트레이터는 작업 진행 중 `dev-progress` 채널(Redis Pub/Sub)로 진행률 발행:

```
채널: dev-progress:{taskId}
메시지: { todoId: string, status: "started"|"completed"|"failed", progress: number }
```

- 런타임 서버가 구독 → `task:progress` WebSocket 이벤트로 프론트에 전달
- 진행률 계산: `완료된 todoItem / 전체 todoItem × 100`

##### 개발 오케스트레이터 상태 관리

| 상태 | 설명 | 확인 방법 |
|------|------|----------|
| idle | 대기 중 (큐 비어있음) | `dev-tasks` 큐 waiting=0, active=0 |
| processing | 작업 실행 중 | `dev-tasks` 큐 active > 0 |
| error | CLI 프로세스 비정상 종료 | 헬스체크 실패 (30초 간격 ping) |

- 개발 오케스트레이터가 응답하지 않으면 런타임이 해당 작업을 `failed`로 마킹 + 사용자 알림
- 개발 오케스트레이터는 독립 프로세스 — PM2로 관리, 런타임 서버와 분리

### 코어 워크플로우: 출시 후 서비스 업데이트 (v2 / v3 / vN)

런칭 후 서비스에 기능 추가·개선 시 사용하는 워크플로우.

#### 트리거

사용자가 채팅으로 특정 팀에 업데이트를 요청.

```
예시:
  "기획팀, 결제 기능 추가하고 싶어"
  "개발팀 + 전략팀, 구독 모델 추가하자"
  "구독 결제 기능 넣어줘" (팀 미지정 → 비서 에이전트가 자동 선택)
```

#### 실행 흐름

```
1. 비서 에이전트가 지정된 팀에 요청 라우팅
   (팀 미지정 시 비서가 최적 팀 자동 선택)
       │
       ▼
2. 배정된 팀이 TEAM_MEETING 개최
   - 서비스 운영에 도움이 되는가?
   - 기술적 실현 가능성 평가
   - 리스크 및 영향도 분석
   - 우선순위 및 일정 추정
       │
       ▼
3. 미팅 결론을 사용자에게 제출
       │
       ▼
4. REVISION_LOOP (사용자 만족까지 반복)
   → 사용자: "X를 변경해" 또는 "Y를 재검토해"
   → 팀이 후속 미팅 → 제안 수정
   → 수정 결과를 사용자에게 제출
   → 사용자 만족? → YES → 승인된 업데이트 실행
                  → NO  → 수정 루프 반복
       │
       ▼
5. 승인된 변경사항을 적절한 파이프라인 단계로 실행
   (Workflow 1의 Step 4~6 활용 가능)
```

#### 공통 규칙 (Universal Rules)


| 규칙            | 동작                                                                              |
| ------------- | ------------------------------------------------------------------------------- |
| APPROVAL_GATE | 사용자가 "approved" 또는 "revision_requested" 응답할 때까지 차단. 수정 시 이전 모든 피드백을 컨텍스트로 유지    |
| REVISION_LOOP | 사용자가 명시적으로 승인할 때까지 무제한 반복. 매 반복마다 수정 이력 보존, 이전 대비 변경점 명시                        |
| MANUAL_STEP   | AI가 실행 불가한 단계 (배포, 외부 서비스 등). 단계별 절차, 명령어, 필요 계정/도구, 검증 체크리스트 포함 가이드 전달         |
| TEAM_MEETING  | 관련 에이전트/팀이 구조화된 미팅 진행. 실현 가능성, 리스크, 이점 평가 후 요약·권고사항을 사용자에게 제출                   |
| AGENT_ROUTING | 비서 에이전트가 모든 요청의 초기 라우팅 담당. 단계 유형 + 에이전트 스킬 + 가용성 기반 자동 배정. 사용자가 팀/에이전트 직접 지정 가능 |


→ [에이전트 시스템 상세](03-agent-system.md) | [LLM 백엔드 전략](04-llm-backend.md) | [DB 스키마](05-database.md) | [API 설계](06-api.md)

---
