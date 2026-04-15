# AI Agent Office - 오케스트레이터 아키텍처

## 프로젝트 개요

**Name**: AI Agent Office
**Type**: Web Application (Single Page Application)
**Purpose**: 가상 2D 픽셀아트 오피스에서 자율적으로 일하는 AI 에이전트 시스템, 채팅 인터페이스로 관리

### 핵심 컨셉

픽셀아트 캐릭터로 시각화된 AI 에이전트가 가상 오피스에서 작업.
사용자는 채팅으로 에이전트와 상호작용하고, 에이전트는 미팅·작업 위임·학습을 통해 협업 — 모든 활동이 2D 캔버스에서 실시간 표시.

```
+----------------------------------------------------------+
|  Browser (Single Page)                                    |
|                                                           |
|  +-------------------+  +------------------------------+  |
|  |                   |  |                              |  |
|  |   Chat Panel      |  |   2D Canvas Office           |  |
|  |                   |  |   (Pixel-art characters       |  |
|  |  - Project chat   |  |    walking, sitting,          |  |
|  |  - Agent chat     |  |    meeting, working)          |  |
|  |  - Auto-routing   |  |                              |  |
|  |                   |  |                              |  |
|  +-------------------+  +------------------------------+  |
|                                                           |
|  +-----------------------------------------------------+  |
|  |  Dashboard / Management Panel                        |  |
|  |  (Agent status, tasks, monitoring, team management)  |  |
|  +-----------------------------------------------------+  |
+----------------------------------------------------------+
```

### 설계 원칙

1. **Single Page** — 채팅 + 오피스 + 대시보드가 한 화면 (핵심 기능은 페이지 이동 없음)
2. **Visual-First** — 에이전트 상태가 오피스 캔버스에서 항상 시각적으로 보임
3. **Chat-Driven** — 모든 명령은 채팅으로 전달, UI는 모니터링/시각화용
4. **Autonomous** — 에이전트가 독립적으로 작업·협업·성장
5. **Project-Centric** — 프로젝트 단위로 작업과 채팅이 조직됨

### 레퍼런스 구현

- **2D Office Engine**: `D:\나만의회사\pixel-agents-main` 포크
  - Canvas 2D 렌더링, 캐릭터 스프라이트, 오피스 레이아웃, 캐릭터 이동/길찾기
  - 기존 기능 보존 및 확장

---

## 기술 스택

### 프론트엔드

- **프레임워크**: React `19.x`
- **상태관리**: Zustand `5.x`
- **빌드도구**: Vite `8.x`
- **스타일링**: Tailwind CSS `4.x`
- **2D 렌더링**: PixiJS `8.x`

### 백엔드

- **런타임**: Node.js `22 LTS` (Active LTS, ~2027-04 지원)
- **언어**: TypeScript `6.x`
- **프레임워크**: Fastify `5.x`
- **실시간 통신**: @fastify/websocket `11.x`
- **인증**: @fastify/jwt `10.x`
- **검증**: Zod `4.x`
- **작업 큐**: BullMQ `5.x`
- **로거**: Pino `10.x` (Fastify 내장)

### 데이터베이스

- **메인 DB**: PostgreSQL `17`
- **캐시/큐**: Redis `8.x`
- **ORM**: Drizzle ORM `0.45.x` + Drizzle Kit

### 테스트

- **유닛/통합**: Vitest `4.x`
- **E2E**: Playwright `1.59.x`

### 인프라

- **배포 환경**: DB+Redis+LiteLLM은 Docker, API/Frontend는 PM2 `6.x`
  ```javascript
  // ecosystem.config.cjs
  module.exports = {
    apps: [
      {
        name: "ai-office-api",
        script: "./packages/server/dist/server.js",
        instances: 1,              // 단일 인스턴스 (WebSocket 상태 공유 불필요)
        autorestart: true,
        max_restarts: 10,
        restart_delay: 3000,       // 3초 대기 후 재시작
        max_memory_restart: "512M",
        kill_timeout: 35000,       // graceful shutdown 대기 (30초 + 5초 여유)
        env: { NODE_ENV: "production" },
        error_file: "~/.pm2/logs/ai-office-error.log",
        out_file: "~/.pm2/logs/ai-office-out.log",
        merge_logs: true,
        log_date_format: "YYYY-MM-DD HH:mm:ss",
      },
      {
        name: "ai-office-dev-orch",    // 개발 오케스트레이터
        script: "./packages/server/dist/orchestrator.js",
        instances: 1,
        autorestart: true,
        max_restarts: 5,
        restart_delay: 5000,
        max_memory_restart: "256M",
        env: { NODE_ENV: "production" },
      }
    ]
  };
  ```
#### Graceful Shutdown (SIGTERM 처리)

PM2 재시작·배포·스케일링 시 데이터 유실을 방지하기 위한 종료 순서:

```
SIGTERM 수신
  │
  ├─ 1. 새 요청 수신 중단
  │     - Fastify `server.close()` 호출 → 신규 HTTP/WebSocket 연결 거부
  │     - BullMQ Worker의 `close()` 호출 → 신규 작업 인출 중단
  │
  ├─ 2. 진행 중 작업 완료 대기 (최대 30초)
  │     - 활성 LLM 호출: 응답 수신까지 대기 (타임아웃 잔여 시간과 30초 중 짧은 쪽)
  │     - BullMQ 활성 작업: 현재 처리 중인 작업 완료까지 대기
  │     - 30초 초과 시: 미완료 LLM 호출 강제 abort → 작업 status 'pending'으로 롤백
  │
  ├─ 3. WebSocket 연결 정리
  │     - 연결된 클라이언트에 `system:server_restart` 이벤트 전송
  │     - 클라이언트는 해당 이벤트 수신 시 자동 재연결 모드 진입
  │     - 모든 WebSocket 연결 종료
  │
  ├─ 4. 리소스 해제
  │     - Redis 연결 종료
  │     - PostgreSQL 커넥션 풀 드레인 (`pool.end()`)
  │
  └─ 5. 프로세스 종료
        - PM2가 exit 코드 0 확인 → 재시작 수행
```

- PM2 설정: `kill_timeout: 35000` (35초, 내부 30초 대기 + 5초 여유)
- `working` 상태 에이전트는 서버 재시작 후 DB 상태 검증에서 복구 (재해 복구 절차 참조)

- **CI/CD**: 없음
- **컨테이너**: Docker Compose (PostgreSQL + Redis + LiteLLM Proxy)
  - LiteLLM Proxy: `ghcr.io/berriai/litellm:main-latest` 이미지, 포트 4000
  - LiteLLM 설정: `litellm_config.yaml` (모델 라우팅, API 키는 환경변수 참조)
  - Ollama는 호스트에서 직접 실행 (GPU 접근 필요)

### 프로젝트 디렉토리 구조

```
ai-agent-office/
├── docker-compose.yml              # PostgreSQL + Redis + LiteLLM Proxy
├── .env                            # 환경변수 (ACCESS_CODE, API 키 등)
├── .env.example                    # 환경변수 템플릿
├── package.json                    # 모노레포 루트
├── tsconfig.json
│
├── packages/
│   ├── client/                     # 프론트엔드 (React + PixiJS)
│   │   ├── src/
│   │   │   ├── app/                # 앱 진입점, 라우터, 레이아웃
│   │   │   ├── components/         # 공통 UI 컴포넌트
│   │   │   ├── features/           # 기능별 모듈
│   │   │   │   ├── chat/           # 채팅 패널
│   │   │   │   ├── dashboard/      # 대시보드 패널
│   │   │   │   ├── office/         # 2D 오피스 캔버스 (PixiJS)
│   │   │   │   ├── agents/         # 에이전트 관리 UI
│   │   │   │   ├── projects/       # 프로젝트 관리 UI
│   │   │   │   └── settings/       # 설정 (LLM 키, 예산 등)
│   │   │   ├── stores/             # Zustand 스토어
│   │   │   ├── hooks/              # 커스텀 React hooks
│   │   │   ├── lib/                # API 클라이언트, WebSocket, 유틸리티
│   │   │   └── types/              # 공유 타입 정의
│   │   ├── public/
│   │   │   └── assets/             # 스프라이트 PNG, 폰트
│   │   └── vite.config.ts
│   │
│   └── server/                     # 백엔드 (Fastify)
│       ├── src/
│       │   ├── app.ts              # Fastify 앱 팩토리
│       │   ├── server.ts           # 서버 진입점
│       │   ├── routes/             # API 라우트 (도메인별)
│       │   │   ├── auth.ts
│       │   │   ├── chat.ts
│       │   │   ├── agents.ts
│       │   │   ├── projects.ts
│       │   │   ├── tasks.ts
│       │   │   ├── teams.ts
│       │   │   ├── meetings.ts
│       │   │   ├── llm.ts
│       │   │   ├── budget.ts
│       │   │   └── system.ts
│       │   ├── services/           # 비즈니스 로직
│       │   │   ├── orchestrator.ts  # 런타임 오케스트레이터 코어
│       │   │   ├── agent-matcher.ts # 에이전트 매칭 엔진
│       │   │   ├── llm-client.ts    # LiteLLM/OpenRouter 클라이언트
│       │   │   ├── queue.ts         # BullMQ 큐 관리
│       │   │   └── meeting.ts       # 미팅 진행 엔진
│       │   ├── db/                 # Drizzle ORM
│       │   │   ├── schema.ts       # Drizzle 스키마 정의 (source of truth)
│       │   │   ├── index.ts        # DB 연결
│       │   │   └── migrations/     # Drizzle Kit 마이그레이션 파일
│       │   ├── ws/                 # WebSocket 이벤트 핸들러
│       │   ├── plugins/            # Fastify 플러그인 (auth, cors 등)
│       │   ├── lib/                # 유틸리티, 상수, 헬퍼
│       │   └── types/              # 서버 타입 정의
│       └── tsconfig.json
│
├── packages/shared/                # 클라이언트/서버 공유 타입, 상수
│   └── src/
│       ├── types.ts                # Agent, Task, Project 등 공유 인터페이스
│       └── constants.ts            # 상태값, 이벤트명 등
│
└── scripts/                        # 개발 오케스트레이터 스크립트
    ├── orchestrator.ts             # TODO 파싱 → 디스패치
    └── codemap.ts                  # Codemap 생성기
```

#### Codemap 생성 (scripts/codemap.ts)

프로젝트 소스 코드를 분석하여 파일 간 의존관계 맵을 생성하는 스크립트.

**출력 형식** (JSON):
```json
{
  "files": {
    "src/routes/agents.ts": {
      "imports": ["src/services/agent.service.ts", "src/db/schema.ts"],
      "exports": ["agentRoutes"],
      "tests": ["tests/routes/agents.test.ts"]
    }
  }
}
```

- **실행**: `npm run codemap` → `packages/server/codemap.json` 생성
- **트리거**: 개발 작업 디스패치 전 자동 실행 (변경 감지 시에만)
- **관련 파일 선택 알고리즘**:
  1. TODO에 명시된 파일 목록 (Files 메타데이터)
  2. \+ 해당 파일의 직접 import 의존성 (1-depth)
  3. \+ 관련 테스트 파일
  4. 토큰 예산(모델 컨텍스트의 20%) 초과 시 의존성부터 제거

- **모노레포**: 단일 레포에 `client` + `server` + `shared` 패키지
- **기능별 모듈**: `features/` 하위에 도메인별로 조직 (채팅, 대시보드, 오피스 등)
- **서비스 계층**: `routes/` → `services/` → `db/` 3단 분리

### 타입 공유 전략

```
packages/server/src/db/schema.ts  (Drizzle 스키마 — source of truth)
         │
         │  InferSelectModel<typeof agents>  →  AgentRow
         │  InferInsertModel<typeof agents>  →  AgentInsert
         ▼
packages/shared/src/types.ts  (클라이언트/서버 공유 타입)
         │
         │  export type Agent = AgentRow & { skills: Skill[] }  // 조합 타입
         │  export type AgentStatus = "idle" | "working" | ...  // 리터럴 유니온
         │  export type WsEvent<T> = { event: string; data: T } // 이벤트 래퍼
         ▼
packages/client/src/types/     (클라이언트 전용 UI 타입)
packages/server/src/types/     (서버 전용 내부 타입)
```

- **DB 타입**: Drizzle의 `InferSelectModel` / `InferInsertModel`로 자동 추출 → `shared`에 re-export
- **API 응답 타입**: `shared/types.ts`에서 DB 타입을 조합하여 정의 (예: `Agent = AgentRow + skills`)
- **이벤트 타입**: `shared/types.ts`에서 WebSocket 이벤트 페이로드 타입 정의
- **상수**: `shared/constants.ts`에서 상태값, 이벤트명, 역할명 등을 `as const`로 정의

---

## 문제 정의

AI Agent Office의 자율 에이전트 시스템을 구축하면서 해결해야 할 핵심 과제.

### 핵심 과제

1. **컨텍스트 품질 vs 토큰 비용** — 전체 컨텍스트 = 정확하지만 비쌈, 최소 컨텍스트 = 저렴하지만 누락 발생
2. **CLI 사용량 제한** — Max 요금제($200/월)에 5시간/주간 사용 상한이 있어 자율 24/7 운영 불가
3. **이중 비용 위험** — Max 구독료 + LLM API 비용 = 높은 월간 지출
4. **Multi-LLM 종속** — 단일 SDK(예: Anthropic Agent SDK) 사용 시 다른 LLM의 강점 활용 불가
5. **런타임 에이전트 비용** — 오피스 에이전트가 24/7 자율 동작하므로 LLM 호출 비용이 누적됨

---

## 전체 시스템 아키텍처: 3계층 구조

AI Agent Office는 3계층 아키텍처로 구성.

- **계층 1 (프레젠테이션)**: React + PixiJS (UI + 2D 오피스)
- **계층 2 (애플리케이션)**: Fastify + WebSocket + BullMQ (API + 실시간 + 큐)
- **계층 3 (데이터)**: PostgreSQL + Redis (영속 저장 + 캐시/큐)

별도로 **개발 오케스트레이터**(빌드 파이프라인)가 개발 자동화를 담당.

```
┌─────────────────────────────────────────────────────────────┐
│         계층 1: 프레젠테이션 (React + PixiJS)                 │
│                                                             │
│  ┌─────────────┐  ┌──────────────────┐  ┌───────────────┐  │
│  │ Chat Panel  │  │ 2D Office Canvas │  │  Dashboard    │  │
│  │ (React)     │  │  (PixiJS)        │  │  (React)      │  │
│  └──────┬──────┘  └────────▲─────────┘  └───────▲───────┘  │
│         │                  │                    │           │
│         │          WebSocket (실시간 이벤트)       │           │
└─────────┼──────────────────┼────────────────────┼───────────┘
          │                  │                    │
          ▼                  │                    │
┌─────────────────────────────────────────────────────────────┐
│         계층 2: 애플리케이션 (Fastify + WebSocket + BullMQ)   │
│                                                             │
│  ┌──────────────────────────────────────────────────────┐   │
│  │         런타임 오케스트레이터                             │   │
│  │                                                      │   │
│  │  [비서 에이전트 (라우터)]                               │   │
│  │         │                                            │   │
│  │         ▼                                            │   │
│  │  [에이전트 매처] → [매칭된 에이전트]                     │   │
│  │         │                                            │   │
│  │         ▼                                            │   │
│  │  [작업 실행 엔진] ──→ [2D 상태 업데이트] ──→ WebSocket   │   │
│  │         │                                            │   │
│  │         ▼                                            │   │
│  │  [BullMQ 작업 큐] ──→ [결과/이력 저장소]                │   │
│  └──────────────────────────┬───────────────────────────┘   │
│                             │                               │
│                    LLM API 호출                              │
│                             │                               │
│  ┌──────────────────────────▼───────────────────────────┐   │
│  │         Multi-LLM 백엔드 (LiteLLM Proxy)       │   │
│  │                                                      │   │
│  │  ┌──────────┐  ┌───────────┐  ┌──────────┐          │   │
│  │  │ Claude   │  │ GPT-4o / │  │ Ollama   │          │   │
│  │  │ API      │  │ Gemini   │  │ (로컬)    │          │   │
│  │  │ (BYOK)   │  │          │  │          │          │   │
│  │  └──────────┘  └───────────┘  └──────────┘          │   │
│  └──────────────────────────────────────────────────────┘   │
└──────────────────────────┬──────────────────────────────────┘
                           │
                           ▼
┌─────────────────────────────────────────────────────────────┐
│         계층 3: 데이터 (PostgreSQL + Redis)                   │
│                                                             │
│  ┌──────────────────────┐  ┌────────────────────────────┐   │
│  │ PostgreSQL 17        │  │ Redis 8.x                  │   │
│  │ - agents, projects   │  │ - BullMQ 큐 저장소          │   │
│  │ - tasks, teams       │  │ - 세션 캐시                 │   │
│  │ - chat_messages      │  │ - Rate limit 카운터         │   │
│  │ - meetings           │  │ - 에이전트 상태 캐시 (읽기용) │   │
│  │ - llm_call_logs      │  │                            │   │
│  └──────────────────────┘  └────────────────────────────┘   │
└─────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────┐
│         별도: 개발 오케스트레이터 (빌드 파이프라인)              │
│                                                             │
│  TODO 파싱 → 컨텍스트 준비 → 모델 라우팅 → 디스패치 → 검증    │
│                                                             │
│  Claude Code CLI (BYOK) + LiteLLM + Ollama                 │
└─────────────────────────────────────────────────────────────┘
```

---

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

### 런타임 에이전트 → LLM 매핑


| 에이전트 역할   | LLM 백엔드     | 이유                   |
| --------- | ----------- | -------------------- |
| 비서 (라우터)  | Haiku       | 빠른 의도 분류, 저비용, 높은 빈도 |
| 일반 작업자    | Sonnet      | 코딩/분석 등 주요 작업        |
| 시니어/아키텍트  | Opus        | 복잡한 의사결정, 깊은 추론      |
| 문서/콘텐츠 작성 | GPT-4o      | 창의적 글쓰기 강점           |
| 대용량 코드 리뷰 | Gemini 2.5 Flash | 1M+ 컨텍스트 윈도우    |
| 단순 변환/포맷팅 | Ollama (로컬) | 무료, 낮은 지연            |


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

```
Input: 사용자 메시지 텍스트
Process:
  1. 비서 에이전트가 메시지 의도·키워드 분석
  2. 에이전트 역할·스킬과 매칭:
     - 코드/기술 → Developer
     - 디자인/UI/비주얼 → Designer
     - 계획/일정/로드맵 → Planner
     - 리뷰/품질 → Reviewer
     - 리서치/분석 → Researcher
  3. 복수 매칭 시 스코어링 (가중 합산, 최고점 에이전트 선택):
     - 스킬 숙련도 매칭 (가중치 50%) — `proficiency / 100` (0.0~1.0 정규화)
     - 현재 작업량 (가중치 30%) — `1 - (activeTasks / MAX_TASKS)` (MAX_TASKS=5, 0.0~1.0, 작을수록 높은 점수)
     - 가용 상태 (가중치 20%) — idle=1.0, working=0.5, meeting/offline=0 (미팅/오프라인은 후보 제외)
     - **최종 점수**: `skill×0.5 + workload×0.3 + availability×0.2` (0.0~1.0)
     - **동점 처리**: 최종 점수 동일 시 ① 스킬 레벨이 높은 에이전트 ② 생성일이 빠른 에이전트(activeSince) 순으로 결정
     - **비서 LLM 파싱 실패**: 의도 분석 결과가 예상 포맷이 아닐 시 Zod 검증 → 실패하면 사용자에게 "질문을 다시 입력해주세요" 안내 (폴백 매칭 시도하지 않음)
  4. 선택된 에이전트에 메시지 전달
  5. 사용자에게 선택 결과·이유 알림
  6. 매칭 실패 시 (후보 0명):
     - 전원 offline → "현재 가용한 에이전트가 없습니다. 에이전트 상태를 확인해주세요." 안내
     - 전원 meeting → "모든 에이전트가 미팅 중입니다. 미팅 종료 후 자동으로 전달됩니다." + 메시지 큐잉
     - 스킬 매칭 0건 → "적합한 에이전트를 찾지 못했습니다. 에이전트를 직접 지정해주세요." 안내
Output: 매칭된 에이전트에 메시지 도달 (또는 큐잉/실패 안내)
```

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
```

#### pipelineStepStatus 상태 전이

| 현재 상태 | → 다음 상태 | 트리거 | 비고 |
|-----------|------------|--------|------|
| null | in_progress | 파이프라인 단계 시작 | 프로젝트 생성 또는 이전 단계 approved |
| in_progress | pending_approval | APPROVAL_GATE 단계 작업 완료 | Step 3,7,8,9 |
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
| PDF | 텍스트 추출 후 삽입 | 서버에서 `pdf-parse` 등으로 사전 추출, 추출 실패 시 파일명만 참조 |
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
  history: TaskEvent[]             // 실행 로그 전체
  createdAt: Date
  completedAt: Date | null
}

// 작업 결과 구조
interface TaskResult {
  summary: string;                     // 작업 결과 요약 텍스트
  artifacts?: string[];                // 생성된 산출물 (파일 경로, URL 등)
  metadata?: Record<string, unknown>;  // 작업 유형별 추가 데이터 (코드 diff, 리서치 출처 등)
}
```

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

#### 작업 진행률 추적

| 방식 | 산출 기준 | 비고 |
|------|----------|------|
| 서브태스크 기반 | `완료된 서브태스크 / 전체 서브태스크 × 100` | 서브태스크가 있는 작업 |
| 에이전트 보고 | 에이전트가 `task:progress` 이벤트로 0-100 직접 보고 | 서브태스크 없는 단일 작업 |
| 단계 기반 | 작업 상태 매핑: pending=0, assigned=10, in_progress=50, review=80, completed=100 | 진행률 미보고 시 폴백 |

- `task_events`의 `progress` 이벤트 data: `{ "progress": 65, "message": "API 엔드포인트 3/5 완료" }`
- 대시보드 진행률 바는 위 3가지 방식을 우선순위 순으로 적용 (서브태스크 > 에이전트 보고 > 단계 기반)

#### 작업 가시성


| 뷰            | 사용자에게 보이는 것                     |
| ------------ | ------------------------------- |
| Chat         | 실시간 진행 업데이트, 최종 결과              |
| 2D Office    | 에이전트 캐릭터 작업/미팅 애니메이션            |
| Dashboard    | 작업 카드 (상태, 진행률, 배정 에이전트)        |
| Task History | 전체 타임라인: 생성 → 배정 → 작업 → 리뷰 → 완료 |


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
| 미팅 종료   | 미팅 요약 게시     | 캐릭터들 책상 복귀    | 미팅 로그 추가       |
| 작업 완료   | 결과 게시        | X idle 복귀     | X 카드 완료 표시     |
| 에이전트 에러 | 에러 메시지       | X 에러 애니메이션    | 알림 배지 증가       |
| 스킬 레벨업  | "X가 Y 스킬 향상" | 축하 애니메이션      | 스킬 바 성장        |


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

#### 초기 로드 API (`GET /api/system/bootstrap`)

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

##### Revision Loop 최대 반복 횟수

- **REVISION_LOOP 최대 반복**: 제한 없음 (의도적 설계)
- 이유: 사용자 만족은 주관적이며, 비용 상한으로 자연 제한됨
- 대신 **알림 제공**: 5회 반복 시 "이 단계에서 5회 수정이 진행되었습니다. 요구사항을 재정리하시겠습니까?" 안내
- 10회 반복 시 추가 알림: "반복 수정이 많습니다. 에이전트 변경 또는 접근 방식 재검토를 권장합니다."

##### 파이프라인 중 에이전트 삭제

| 상황 | 처리 | 비고 |
|------|------|------|
| 해당 Step 담당 에이전트 삭제 | 작업을 `pending`으로 되돌림 → 비서 에이전트가 대체 에이전트 자동 매칭 | 매칭 실패 시 사용자 알림 |
| 팀 리드 삭제 | 팀 리드 부재 처리(기존 규칙) + 파이프라인은 임시 리드가 계속 진행 | 리드 부재 시 파이프라인 일시 정지 |
| Secretary 삭제 (파이프라인 중) | 파이프라인 자체는 영향 없음 (이미 배정된 에이전트가 수행) | 신규 라우팅만 불가 |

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
  complexity: "simple" | "complex";
}
```

##### 결과 반환

개발 오케스트레이터가 작업 완료/실패 시 `dev-results` 큐에 결과 등록:

```typescript
interface DevResultPayload {
  taskId: string;            // 원본 런타임 작업 ID
  status: "completed" | "failed" | "partial";
  results: {
    todoId: string;
    status: "completed" | "failed";
    summary: string;         // 변경사항 요약
    filesChanged: string[];  // 실제 변경된 파일 목록
    verification: {          // 검증 게이트 결과
      build: "pass" | "fail" | "skip";
      lint: "pass" | "fail" | "skip";
      test: "pass" | "fail" | "skip";
      errorLog?: string;     // 실패 시 에러 메시지
    };
  }[];
  tokenUsage: { input: number; output: number; cost: number };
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


---

## 에이전트 시스템 설계

런타임 오케스트레이터 내부에서 동작하는 에이전트의 데이터 모델, 역할, 시각화, 성장 시스템.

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
  SELECT (approved_tasks::float / NULLIF(total_tasks, 0)) * 100
    FROM skills WHERE agent_id = :agentId  -- 전체 스킬 평균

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
| learning | working | 우선순위 1 인터럽트 |
| meeting | idle | 미팅 종료 |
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

#### Secretary 라우팅 프롬프트

사용자 메시지를 적절한 에이전트에 라우팅하기 위한 LLM 호출 스펙:

- **입력**: 사용자 메시지 + 현재 에이전트 목록(역할, 상태, 스킬)
- **출력**: Zod 검증 JSON
  ```json
  {
    "targetAgentId": "uuid",     // 라우팅 대상 에이전트
    "confidence": 0.0-1.0,       // 라우팅 확신도
    "reasoning": "string"        // 판단 근거 (system 메시지로 채팅에 표시)
  }
  ```
- **confidence < 0.5** → 사용자에게 에이전트 직접 지정 요청
- **Zod 검증 실패** → 키워드 폴백 라우팅 시도, 그래도 실패 시 직접 지정 요청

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
| 미팅 시작 | 빈 회의실 자동 배정 (첫 번째 빈 회의실) | 회의실 ID: "meeting-room-1", "meeting-room-2" |
| 모든 회의실 사용 중 | 미팅 대기열에 등록 → 회의실 비면 자동 시작 | `meeting.status = 'scheduled'` 유지, 사용자에게 "회의실 대기 중" 안내. 대기 순서: ① 사용자 수동 트리거 미팅 우선 ② 같은 유형이면 `created_at` FIFO |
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


#### 숙련도 측정 기준

레벨업 조건 (스킬 유형별 개별 카운트: coding, documentation, research, review 등):

| 레벨 | 필요 작업 수 | 필요 긍정 피드백 비율 | 품질 임계값 |
|------|------------|-------------------|----------|
| Beginner → Intermediate | 10건+ | 60%+ | 통과 |
| Intermediate → Advanced | 30건+ | 75%+ | 통과 |
| Advanced → Expert | 100건+ | 85%+ | 통과 |

- 작업 수와 피드백 비율 **모두 충족** 시 레벨업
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
    → Beginner +5, Intermediate +3, Advanced +2, Expert +1

  Δ_down 계산:
    Δ_down = 3  (고정, 레벨 무관)

레벨업 시:
  proficiency를 리셋하지 않음 — 연속적으로 누적
  (레벨업 조건은 total_tasks + approved 비율 기준, proficiency와 독립)

예시:
  Beginner 에이전트, coding 스킬:
    10건 완료 (8건 승인, 2건 거절)
    → proficiency = (8 × 5) - (2 × 3) = 34
    → 레벨업 조건 충족 (10건+, 80%+) → Intermediate 승격
```

- 매칭 스코어링에서 `proficiency / 100`으로 정규화하여 사용 (0.0~1.0)
- 같은 레벨이라도 proficiency 차이로 정밀한 매칭 가능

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
4. depth ≥ 1 (서브태스크, 루트 작업은 routine 불가)

- routine 작업은 Intermediate+ 에이전트가 사용자 승인 없이 자동 완료 가능
- qualityScore 계산 시 자동 완료된 routine 작업은 "approved"로 간주

#### 레벨별 자율 행동 범위

| 레벨 | 자율 행동 범위 | 승인 필요 여부 |
|------|--------------|-------------|
| Beginner | 서브태스크 생성 불가, 단일 작업만 수행 | 모든 작업 결과 승인 필요 |
| Intermediate | 서브태스크 1단계까지 생성 가능 | 루틴 작업은 자동 완료 |
| Advanced | 서브태스크 2단계까지 생성 가능 | 복잡 작업만 승인 필요 |
| Expert | 서브태스크 3단계까지 생성 가능 | 사용자 요청 시만 리뷰 |

#### 학습 데이터 저장

- **저장 위치**: DB 테이블 (`skills`)
  ```sql
  skills (
    agent_id UUID FK, skill_type VARCHAR, level VARCHAR,
    proficiency INT, total_tasks INT, approved_tasks INT,
    rejected_tasks INT, level_up_at TIMESTAMPTZ
  )
  ```
- **프롬프트 반영 방식**: 시스템 프롬프트에 스킬 레벨 컨텍스트 주입
  ```
  예: "당신은 coding Advanced 레벨입니다. 서브태스크 2단계까지 생성 가능하며,
       복잡 작업만 사용자 승인이 필요합니다."
  ```

#### 캐릭터 시각적 업그레이드

| 레벨 | 시각적 변화 | 구현 방식 |
|------|-----------|----------|
| Beginner | 기본 스프라이트 | 기본 스프라이트시트 |
| Intermediate | 색상 강조 + 이름표 뱃지 | 스프라이트 팔레트 스왑 |
| Advanced | 악세서리 추가 (모자/안경 등) | 레이어 오버레이 |
| Expert | 특수 이펙트 (빛나는 아우라) | PixiJS 파티클/필터 |

- 레벨업 시 오피스 화면에 축하 이펙트 표시 (짧은 파티클 애니메이션)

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
| 요약 압축 | transcript > 모델 컨텍스트 윈도우 50% | 초기 라운드를 요약으로 대체, 최근 2라운드만 원문 유지 |
| 강제 종료 | 요약 후에도 > 70% | 팀장이 현재 라운드에서 강제 마무리 |

- 요약 생성: 팀장 에이전트가 Haiku 모델로 이전 라운드 요약 (비용 절감)
- 토큰 추정: 각 발언 저장 시 `tiktoken` 근사치로 토큰 수 기록 → 누적 합산으로 임계값 판단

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
  meetingSchedule: Schedule  // auto-meeting configuration
}
```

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
  3. 리드 에이전트 선정:
     - Planner 역할 우선 (프로젝트 관리 적합)
     - Planner 없으면 가장 높은 최고 스킬 레벨 에이전트
  4. 팀 크기: 최소 2명, 최대 5명 (역할 중복 제거)
Output: { suggestedName, suggestedLead, suggestedMembers }
```

- 자동 구성은 **제안만 반환** — 사용자가 확인 후 `POST /api/teams`로 실제 생성
- 사용 가능한 에이전트 부족 시 부족 역할 안내 + 커스텀 에이전트 생성 제안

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
| working | 진행 중 LLM 호출 완료 대기 → 결과 저장 → 작업을 `pending`으로 되돌림 → 삭제 | 작업은 재배정 가능 상태로 보존 |
| meeting | 미팅 종료 대기 → 삭제 (최대 30분 대기, 초과 시 미팅에서 강제 퇴장 후 삭제) | 미팅 중 삭제 요청 시 미팅 완료 후 처리 |
| learning | 즉시 삭제 | 학습은 비파괴적 작업 |

- 삭제 대기 중인 에이전트는 신규 작업 배정 차단
- 삭제 완료 시 해당 에이전트의 `assigned_agent_id`가 SET NULL된 작업은 재배정 필요 → 사용자 알림

#### 팀 리드 부재 처리

팀 리드 에이전트가 삭제되거나 오프라인이 된 경우:

| 상황 | 자동 처리 | 비고 |
|------|----------|------|
| 리드 삭제 | 팀 멤버 중 최고 스킬 레벨이 가장 높은 에이전트를 임시 리드로 자동 승격 (각 에이전트의 보유 스킬 중 최고 레벨로 비교: Expert > Advanced > Intermediate > Beginner) | 동일 최고 레벨 시 먼저 생성된 에이전트 우선 |
| 임시 리드 부재 (멤버 0명) | 팀 상태를 "leaderless"로 표시 + 사용자 알림 | 사용자가 새 리드 배정 필요 |
| 리드 부재 중 미팅 | 임시 리드가 facilitator 역할 수행 | 임시 리드도 없으면 미팅 연기 + 사용자 알림 |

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

---

## LLM 백엔드 전략

### 주요 결정


| 결정 사항     | 선택                       | 이유                     |
| --------- | ------------------------ | ---------------------- |
| Claude 인증 | API Key (BYOK), Max 구독 X | 사용 상한 없음, 종량제, 24/7 가능 |
| Multi-LLM | LiteLLM Proxy (자체 호스팅) | 단일 인터페이스, Docker 통합, 프라이버시 보장 |
| 단순 작업     | Ollama (로컬)              | 무료, 네트워크 의존 없음         |
| 런타임 라우팅   | 에이전트 역할 기반 자동 선택         | 역할별 최적 모델 매핑           |


### LiteLLM Proxy 통합

```typescript
// 단일 API 인터페이스 → 다중 프로바이더 (LiteLLM Proxy, 자체 호스팅)
// LiteLLM Proxy를 로컬에서 실행하고, OpenAI SDK 호환 엔드포인트로 호출

import OpenAI from "openai";

const llm = new OpenAI({
  baseURL: "http://localhost:4000", // LiteLLM Proxy
  apiKey: process.env.LITELLM_API_KEY,
});

// 비서 에이전트 (빠른 라우팅)
await llm.chat.completions.create({
  model: "claude-haiku-4-5-20251001",
  messages: [{ role: "user", content: "..." }],
});

// 일반 작업자 (코딩/분석)
await llm.chat.completions.create({
  model: "claude-sonnet-4-6-20260217",
  messages: [{ role: "user", content: "..." }],
});

// 시니어 에이전트 (복잡한 추론)
await llm.chat.completions.create({
  model: "claude-opus-4-6-20260205",
  messages: [{ role: "user", content: "..." }],
});

// 문서 작성
await llm.chat.completions.create({
  model: "gpt-4o",
  messages: [{ role: "user", content: "..." }],
});

// 대용량 리뷰
await llm.chat.completions.create({
  model: "gemini/gemini-2.5-flash",
  messages: [{ role: "user", content: "..." }],
});
```

### LLM 응답 스트리밍

채팅 응답에서 사용자 경험을 위해 토큰 단위 스트리밍을 사용:

| 용도 | 스트리밍 | 방식 |
|------|----------|------|
| 채팅 응답 (사용자 대화) | **ON** | LLM → 서버 스트리밍 수신 → WebSocket으로 청크 전달 |
| 작업 수행 (백그라운드) | OFF | 전체 응답 완성 후 결과 저장 |
| 미팅 발언 | OFF | 발언 완성 후 transcript에 기록 → WebSocket 이벤트 |

- **스트리밍 흐름**: LLM `stream: true` → 서버에서 토큰 청크 수신 → `chat:agent_typing` 이벤트로 청크 전달 → 클라이언트에서 점진적 렌더링
- **`chat:agent_typing` 이벤트 확장**: `isTyping: true` 시작 → 중간 청크 `{ ..., chunk: "토큰텍스트" }` → `isTyping: false` 완료
- **토큰 카운트**: 스트리밍 완료 후 전체 토큰 수를 `llm_call_logs`에 기록 (스트리밍 중에는 추정값 사용)

### 장애 대응

- **재시도 정책**:
  - 재시도 가능 에러 (429, 500, 502, 503, timeout): 같은 모델로 최대 2회 재시도, 간격 1초 → 4초 (지수 백오프)
  - 재시도 불가 에러 (400, 401, 403): 즉시 실패, 재시도 없음. 401/403은 API 키 문제 → 사용자 즉시 알림
  - 단일 요청 최대 3회 호출 (원본 1 + 재시도 2) → 비용 최대 3x 제한

- **폴백 전략**: 강등 없음 (모든 티어 동일)
  - 배정된 모델 → 재시도 2회 → 실패 시 사용자 알림
  - 다른 모델로 자동 전환하지 않음 (퀄리티 하락 방지)
  - 사용자가 채팅에서 수동으로 다른 모델/에이전트 재지정 가능

- **타임아웃 설정**: 모델별 차등 + 작업 복잡도 반영

  | 모델 | 기본 타임아웃 | 복잡 작업 타임아웃 | 비고 |
  |------|-------------|-----------------|------|
  | Haiku | 60초 | 120초 | 라우팅/단순 분류 |
  | Ollama (로컬) | 60초 | 180초 | 로컬 하드웨어 성능 의존 |
  | Sonnet | 120초 | 300초 (5분) | 코딩/분석 |
  | GPT-4o | 120초 | 300초 (5분) | 문서/콘텐츠 |
  | Gemini 2.5 Flash | 120초 | 300초 (5분) | 대용량 컨텍스트 |
  | Opus | 180초 | 600초 (10분) | 깊은 추론, 아키텍처 설계 |

  - 작업 생성 시 복잡도 태그 (simple/complex) 부여 → 해당 타임아웃 적용
  - 타임아웃 도달 전 80% 시점에 사용자에게 "응답 대기 중" 알림

### 큐잉 시스템

- **동시 요청 제한**:

  | 범위 | 제한 | 이유 |
  |------|------|------|
  | 전체 동시 요청 | 최대 5개 | 단일 사용자 기준 에이전트 병렬 작업 상한 |
  | 프로바이더당 | 최대 3개 | RPM 초과 방지 |
  | Ollama (로컬) | 최대 1개 | 로컬 GPU/CPU 병목 |

- **큐 구현**: BullMQ (Redis 기반)
  - Redis가 이미 인프라에 포함되어 있으므로 추가 비용 없음
  - 내장 기능: 우선순위 큐, 속도 제한, 재시도, 지연 실행
  - 서버 재시작 시 대기 중이던 요청 복구 가능 (Redis 영속성)

  **큐 이름 통합 목록**:

  | 큐 이름 | 용도 | 프로듀서 | 컨슈머 | 비고 |
  |---------|------|---------|--------|------|
  | `llm-tasks` | 런타임 LLM 호출 (채팅, 작업 수행, 미팅 발언) | 런타임 서버 | 런타임 서버 (Worker) | 우선순위 1~4 적용 |
  | `dlq:llm-tasks` | LLM 작업 DLQ (3회 재시도 초과) | BullMQ 자동 이동 | 수동 처리 | 자동 재시도 없음 |
  | `dev-tasks` | 개발 오케스트레이터 작업 요청 | 런타임 서버 | 개발 오케스트레이터 | DevTaskPayload |
  | `dev-results` | 개발 오케스트레이터 결과 반환 | 개발 오케스트레이터 | 런타임 서버 | DevResultPayload |
  | `meeting-scheduler` | 미팅 cron 트리거 (Stand-up, Retrospective) | BullMQ repeat job | 런타임 서버 | `repeat.tz` 적용 |
  | `cleanup` | 배치 정리 (llm_call_logs 삭제, 소프트 딜리트 정리, 고아 파일) | BullMQ repeat job | 런타임 서버 | 매일 02:00~04:00 |

  **DevTaskPayload / DevResultPayload 스키마**:

  ```typescript
  interface DevTaskPayload {
    taskId: string;
    projectId: string;
    title: string;
    description: string;
    relatedFiles: string[];       // codemap 기반 관련 파일 경로
    testFiles: string[];          // 관련 테스트 파일
    contextSnippets: string[];    // 주입할 코드 스니펫
    complexity: "simple" | "complex";
    agentRole: string;            // 작업 생성 에이전트 역할
    callbackQueue: "dev-results";
  }

  interface DevResultPayload {
    taskId: string;
    status: "success" | "partial" | "failed";
    gates: {
      build: "pass" | "fail" | "skip";
      lint: "pass" | "fail" | "skip";
      typecheck: "pass" | "fail" | "skip";
      test: "pass" | "fail" | "skip";
    };
    artifacts: string[];           // 생성/수정된 파일 경로
    summary: string;
    errorLog?: string;
    tokenUsage: { input: number; output: number; cost: number };
  }
  ```

  - **Dead Letter Queue (DLQ)**: 최대 재시도(3회) 초과 시 실패 작업을 `dlq:llm-tasks` 큐로 이동
    - DLQ 작업은 자동 재시도하지 않음 — 사용자 확인 후 수동 재시도 또는 삭제
    - `GET /api/system/queue` 응답에 `deadLetterCount` 필드 포함
    - DLQ에 작업 진입 시 `queue:dlq_added` 이벤트 발행 → 대시보드 알림

- **우선순위 규칙** (높음 → 낮음):

  | 순위 | 유형 | 예시 |
  |------|------|------|
  | 1 (최우선) | 사용자 직접 요청 | 채팅 메시지, 수동 명령 |
  | 2 | 사용자 트리거 작업 | "이 코드 리뷰해줘" → 리뷰 에이전트 호출 |
  | 3 | 에이전트 자동 작업 | 서브태스크, 자율 판단 호출 |
  | 4 | 백그라운드 작업 | 학습 데이터 갱신, 회고, 스케줄 작업 |

  - 같은 순위 내에서는 FIFO (선입선출)
  - 순위 1 요청 진입 시 순위 4 작업은 자동 일시 중단(pause) — 순위 1 완료 후 자동 재개

### Rate Limiting 대응

- **프로바이더별 RPM/TPM 제한 관리 방법**: 슬라이딩 윈도우

  | 프로바이더 | RPM 기본 한도 | TPM 기본 한도 | 적용 비율 |
  |-----------|-------------|-------------|----------|
  | Anthropic | 플랜별 상이 (50~1000) | 플랜별 상이 | 한도의 80% |
  | OpenAI | 티어별 상이 (60~10000) | 티어별 상이 | 한도의 80% |
  | Google | 프로젝트별 상이 | 프로젝트별 상이 | 한도의 80% |
  | Ollama | 제한 없음 (로컬) | 제한 없음 | GPU 1요청 제한 |

  - 실제 한도의 **80%를 내부 상한**으로 설정 → 버스트 여유 확보
  - 사용자가 설정 화면에서 프로바이더별 실제 RPM/TPM 한도 입력 (BYOK이므로 플랜마다 다름)
  - 슬라이딩 윈도우로 1분 단위 요청 수/토큰 수 추적 (Redis ZSET 활용)

- **제한 도달 시 동작**:
  1. 80% 도달 → 신규 요청 속도 조절 (throttle), 낮은 우선순위 작업 일시 중단
  2. 100% 도달 → 큐에 보류, 윈도우 리셋까지 대기 후 자동 재시도
  3. 연속 429 응답 3회 → 해당 프로바이더 30초 쿨다운, 사용자 알림

- **비용 폭주 방지** (설정 → 비용 관리 페이지에서 사용자 직접 설정):

  | 설정 항목 | 기본값 | 설명 |
  |----------|--------|------|
  | 일일 예산 한도 ($) | 사용자 입력 필수 | 하루 최대 LLM 비용 상한 |
  | 경고 임계값 (%) | 80% | 이 비율 도달 시 알림 + 자동 작업 중지 |
  | 차단 임계값 (%) | 100% | 이 비율 도달 시 사용자 직접 요청만 허용 |
  | 예산 초과 허용 | OFF | ON 시 경고만 하고 차단하지 않음 |
  | 예산 리셋 시각 | 00:00 (로컬) | 일일 예산 초기화 시점 |

  - 경고 임계값 도달 → 자동 작업(우선순위 3, 4) 중지 + 알림
  - 차단 임계값 도달 → 사용자 직접 요청(우선순위 1)만 허용
  - 각 요청의 예상 토큰 수를 사전 추정하여 예산 잔여량과 비교 후 큐 진입 결정

---

## 개발 오케스트레이터 (빌드 파이프라인)

AI Agent Office 자체를 개발하기 위한 자동화된 파이프라인.

### 주요 결정


| 결정 사항   | 선택                        | 이유                             |
| ------- | ------------------------- | ------------------------------ |
| 에이전트 루프 | Claude Code CLI (직접 구축 X) | AGENT.md/SKILL.md/Hooks가 이미 제공 |
| 오케스트레이터 | 경량 스크립트 (Node.js)         | 작업 큐 + 라우팅 + 디스패치 + 검증만 담당     |


### 아키텍처 다이어그램

```
┌──────────────────────────────────────────────┐
│        개발 오케스트레이터 (경량 스크립트)        │
│                                               │
│  1. TODO 파싱 → 작업 큐                        │
│  2. 작업별 컨텍스트 선택 (codemap 기반)          │
│  3. 모델 라우팅 (복잡도 → 최적 백엔드)           │
│  4. 디스패치 & 결과 수집                        │
│  5. 검증 게이트 (test/lint/typecheck)           │
│  6. 비용 추적 & 예산 관리                       │
└──────┬──────────┬──────────┬─────────────────┘
       │          │          │
       ▼          ▼          ▼
 ┌──────────┐ ┌─────────┐ ┌─────────┐
 │Claude    │ │LiteLLM/ │ │Ollama   │
 │Code CLI  │ │OpenRouter│ │(로컬)   │
 │          │ │         │ │         │
 │API Key   │ │GPT /    │ │단순     │
 │(BYOK)    │ │Gemini / │ │작업     │
 │          │ │Claude   │ │무료     │
 │제한 없음  │ │         │ │         │
 │AGENT.md  │ │Multi-LLM│ │         │
 │SKILL.md  │ │라우팅    │ │         │
 │Hooks     │ │         │ │         │
 └──────────┘ └─────────┘ └─────────┘
  복잡한       Multi-LLM    비용
  코딩         라우팅        절감
```

### 개발 오케스트레이터가 하는 일

```
1. 작업 큐 관리       — TODO 파싱, 의존성 해결, 상태 추적
2. 컨텍스트 준비      — codemap을 통해 관련 파일 선택
3. 백엔드 라우팅      — 작업 복잡도 → 적절한 모델/도구
4. 디스패치           — CLI 프로세스 생성 또는 API 호출
5. 결과 검증          — 테스트, 린트, 타입체크 실행
6. 비용 추적          — 작업별 토큰 사용량 기록, 일일 예산 적용
```

### 개발 오케스트레이터가 하지 않는 일

```
- 에이전트 루프 구현         → Claude Code CLI가 처리
- 도구 사용 (파일 R/W, 검색) → CLI가 처리
- 파일 관리                  → CLI가 처리
- 프롬프트 엔지니어링         → AGENT.md / SKILL.md가 처리
```

---

## 비용 분석

### 현재: Max 요금제

```
Max 구독료:              $200/월 (고정)
추가 API 비용:           + 변동
사용 제한 다운타임:       생산성 손실 (5시간/주간 상한)
─────────────────────────────────────
합계:                    $200+/월 + 차단 시간
```

### 제안: API Key (BYOK) 단독 사용

#### 개발 비용 (일 30건 기준)


| 작업 유형 | 입력 토큰 | 출력 토큰 | 비용     |
| ----- | ----- | ----- | ------ |
| 단순    | ~10K  | ~2K   | ~$0.04 |
| 중간    | ~50K  | ~10K  | ~$0.25 |
| 복잡    | ~200K | ~30K  | ~$1.20 |


```
캐싱 미적용:             $90-240/월
프롬프트 캐싱 적용:       $45-120/월
사용 제한 없음:          24/7 운영
─────────────────────────────────────
절감액:                  $80-155/월 + 다운타임 없음
```

#### 런타임 비용 (오피스 에이전트 운영)


| 에이전트 활동     | 모델     | 일일 호출 수 | 일일 비용       |
| ----------- | ------ | ------- | ----------- |
| 채팅 라우팅 (비서) | Haiku  | ~100회   | ~$0.50      |
| 일반 작업 수행    | Sonnet | ~30회    | ~$7.50      |
| 복잡한 의사결정    | Opus   | ~5회     | ~$7.50      |
| 단순 처리       | Ollama | ~50회    | $0          |
| **일일 합계**   |        |         | **~$15.50** |
| **월간 합계**   |        |         | **~$465**   |


#### 런타임 비용 최적화 후

```
최적화 전략:
  1. 프롬프트 캐싱 (안정 컨텍스트 90% 할인)     → -40%
  2. Haiku 우선 라우팅 (80% 작업에 Haiku 사용)  → -30%
  3. Ollama 확대 (단순 작업 로컬 처리)           → -10%
  4. 유휴 시간 LLM 호출 차단                     → -20%

최적화 후 월간: ~$140-200
```

### 모델 라우팅 비용 최적화


| 작업 유형          | 모델                    | 작업당 비용  |
| -------------- | --------------------- | ------- |
| 채팅 라우팅 / 의도 분류 | Haiku ($0.80/$4/M 토큰) | ~$0.005 |
| 코드 리뷰 / 분석     | Haiku                 | ~$0.01  |
| 단순 코드 생성       | Haiku                 | ~$0.02  |
| 중간 코딩          | Sonnet ($3/$15/M 토큰)  | ~$0.25  |
| 복잡한 아키텍처       | Opus ($15/$75/M 토큰)   | ~$1.50  |
| 대용량 파일 분석      | Gemini Flash (저비용)    | ~$0.05  |
| 단순 변환          | Ollama (로컬)           | $0      |


**런타임 + 개발 합산: 작업의 80%는 Haiku/Ollama로 충분** → 평균 비용 대폭 감소.

> **참고**: 위 토큰 단가는 2025년 기준이며, 프로바이더별 가격 변동에 따라 실제 비용이 달라질 수 있습니다. 최신 가격은 각 프로바이더의 pricing 페이지를 확인하세요.

### 내장 비용 제어

```
1. 일일 예산 상한        — $15/일 도달 시 알림/중단 (기본: 런타임+개발 합산, 선택: 분리 관리)
2. 작업별 비용 추적      — 토큰 사용량 기록
3. 프롬프트 캐싱         — 반복 컨텍스트 90% 할인
4. 자동 모델 라우팅      — 에이전트 역할/작업 복잡도 → 최적 모델
5. 유휴 시간 차단        — 에이전트 idle 상태에서 LLM 호출 방지
6. 월간 리포트           — 모델/에이전트/작업 유형별 비용 분석
```

---

## CLI (BYOK) vs Max 요금제 비교


| 항목                  | Max 구독         | API Key (BYOK) |
| ------------------- | -------------- | -------------- |
| 월 비용                | $200 고정        | $45-120 (종량제)  |
| 사용 제한               | 있음 (5시간/주간 상한) | 없음             |
| CLI 기능              | 전체             | **동일**         |
| AGENT.md / SKILL.md | 지원             | **지원**         |
| Hooks               | 지원             | **지원**         |
| 자율 24/7             | 불가능 (상한)       | 가능             |
| 비용 최적화              | 불가능            | 모델 라우팅 가능      |
| 런타임 에이전트 운영         | 상한으로 불가        | **24/7 가능**    |


---

## 컨텍스트 관리 전략

### 1. 자기완결형 작업 명세 (이미 구현됨)

각 TODO 항목에 구현에 필요한 전체 컨텍스트 포함:

- SQL 스키마, API 형식, 검증 방법이 인라인으로 포함
- 원본 스펙 문서 참조 불필요
- TODO 항목 1개 = Worker Agent 작업 1개

### 2. 정밀 컨텍스트 주입

```
하지 말 것: 전체 코드베이스 주입
할 것:     작업별 관련 파일만 주입

Codemap (항상 포함):
  - 파일 → 함수/클래스 요약
  - 의존성 그래프
  - 생성 방법: AST 파싱 (TypeScript Compiler API) → 파일별 export 함수/클래스/타입 추출
  - 갱신 시점: 파일 변경 시 해당 파일만 증분 업데이트 (전체 재생성 불필요)
  - 저장: JSON 파일 (`codemap.json`) — Git 추적, 빌드 시 자동 재생성

관련 파일 (작업별):
  - 수정할 파일
  - 수정 파일의 직접 의존성
  - 관련 테스트 파일
```

### 3. 프롬프트 캐싱

```
캐싱 가능 (작업 간 안정적):
  - Codemap
  - AGENT.md / SKILL.md 내용
  - 프로젝트 컨벤션 / 규칙
  - 에이전트 역할 정의 / 시스템 프롬프트

캐싱 불가 (작업마다 변경):
  - 작업별 파일 내용
  - 현재 작업 설명
  - 채팅 대화 이력 (런타임)
```

### 4. 런타임 에이전트 컨텍스트 관리

```
에이전트별 컨텍스트 윈도우:
  - 역할 정의 (캐싱)           → 에이전트의 역할, 스킬, 성격
  - 프로젝트 컨텍스트 (캐싱)     → 현재 프로젝트 상태, 목표
  - 대화 이력 (슬라이딩 윈도우)   → 최근 50개 메시지만 유지 (모델 컨텍스트 윈도우의 ~30% 이내 목표)
  - 작업 컨텍스트 (작업별)       → 현재 실행 중인 작업 정보
```

### 5. 검증 게이트

```
코드 생성 후:
  코드 생성 → 린트 → 타입체크 → 테스트 → 통과? → 커밋
                                          실패? → 에러 컨텍스트와 함께 재시도
```

---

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
```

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
                  -- BullMQ 큐 우선순위와 1:1 매핑, 자동 결정 규칙:
                  --   1: 사용자 채팅 메시지의 직접 응답 (큐 등록 시 오버라이드)
                  --   2: created_by='user' (사용자가 명시적으로 생성한 작업)
                  --   3: created_by='agent' (에이전트가 서브태스크/자율 생성)
                  --   4: 시스템 자동 생성 — Retrospective 미팅 액션아이템, 스킬 통계 재계산,
                  --      프로젝트 완료 후 아카이빙 작업, 에러 로그 분석 등 비긴급 배치 작업
                  --      (서비스 레이어에서 systemGenerated=true 플래그로 4 부여)
  started_at      TIMESTAMPTZ,                          -- in_progress 전환 시각 (avgResponseTime 계산용)
  pipeline_step   INT,                                  -- 파이프라인 단계 (1~9, NULL이면 비파이프라인 작업)
  complexity      VARCHAR(10) DEFAULT 'simple',         -- 'simple' | 'complex' (타임아웃 결정)
  result          JSONB,                                -- 작업 결과물
  error_count     INT NOT NULL DEFAULT 0,               -- 연속 실패 횟수
  last_error      TEXT,                                 -- 마지막 에러 메시지
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at    TIMESTAMPTZ
);
CREATE INDEX idx_tasks_project ON tasks(project_id);
CREATE INDEX idx_tasks_parent ON tasks(parent_task_id);
CREATE INDEX idx_tasks_agent ON tasks(assigned_agent_id);
CREATE INDEX idx_tasks_status ON tasks(status) WHERE status IN ('pending', 'assigned', 'in_progress');
CREATE INDEX idx_tasks_priority ON tasks(priority, created_at) WHERE status = 'pending';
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
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

#### skills 테이블 (에이전트 스킬 + 성장 통계 통합)

```sql
CREATE TABLE skills (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id        UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  skill_type      VARCHAR(50) NOT NULL,  -- 'coding' | 'documentation' | 'research' | 'review' | 'design' | 'planning'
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
  max_rounds      INT NOT NULL DEFAULT 4 CHECK (max_rounds >= 1),
  actual_rounds   INT NOT NULL DEFAULT 0,
  summary         TEXT,               -- 팀장이 마무리 라운드에서 생성한 전체 요약
  decisions       JSONB,              -- ["합의된 결정사항 1", ...]
  action_items    JSONB,              -- [{ assignee, task, deadline }, ...]
  token_usage     JSONB,              -- { input, output, cost }
  started_at      TIMESTAMPTZ,
  ended_at        TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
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
-- 10일 후 자동 삭제: pg_cron 또는 앱 레벨 배치
-- SELECT cron.schedule('clean-llm-logs', '0 3 * * *', $$DELETE FROM llm_call_logs WHERE created_at < now() - interval '10 days'$$);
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
-- 에이전트 이력 조회 (GET /api/agents/:id/history), 스킬 통계 집계에 사용
```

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

#### model_pricing 테이블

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
| 에이전트 | **하드 딜리트** | 에이전트 재생성이 간단, FK cascade로 정리 |
| 작업/채팅/미팅 | 프로젝트 cascade 따름 | 프로젝트 복구 시 함께 복구 |
| LLM 로그 | 10일 후 자동 하드 딜리트 | 저장 공간 관리 |

- 소프트 딜리트된 프로젝트: API 목록 조회에서 기본 제외, `?includeDeleted=true`로 포함 가능
- 복구: `PATCH /api/projects/:id { "restore": true }` → `deleted_at`을 NULL로 리셋
- 영구 삭제: 소프트 딜리트 후 30일 경과 시 배치 작업으로 하드 딜리트

### 영속성 전략

- **에이전트 상태 Source of Truth**: PostgreSQL (쓰기는 항상 PostgreSQL 먼저 → Redis 캐시 갱신)
- **서버 재시작 시 에이전트 상태 복구**: PostgreSQL에서 마지막 상태 로드 → Redis 캐시 재구축
- **채팅 이력 보관**: 전체 보관
- **파일/아티팩트 저장소**: 로컬 파일시스템

### 디스크 사용량 관리

| 대상 | 정리 전략 | 주기 |
|------|----------|------|
| `llm_call_logs` | 10일 후 자동 삭제 (pg_cron 또는 앱 배치) | 매일 03:00 (budget_settings.timezone 기준) |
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

---

## 인증 & 보안

### 사용자 인증

- **멀티유저 지원 여부**: 단일 사용자 전용
- **인증 방식**: 접근 코드 (Access Code)
  - 서버 시작 시 환경변수 `ACCESS_CODE`에 설정된 고정 코드로 인증
  - 로그인 화면에서 접근 코드 입력 → JWT 발급
  - 비밀번호 해싱 불필요 (단일 사용자 + 환경변수 관리)
- **세션 관리**: JWT (@fastify/jwt)
  - Access Token: 24시간 유효 (단일 사용자이므로 긴 TTL)
  - Refresh Token: 없음 (만료 시 접근 코드 재입력)
- **인증 엔드포인트**:
  ```
  POST /api/auth/login    — 접근 코드 검증 → JWT 발급
  POST /api/auth/verify   — JWT 유효성 확인 (프론트 앱 시작 시)
  ```

### API 키 보안

- **BYOK 키 저장 위치**: 환경변수 (.env, .gitignore 필수)
- **키 암호화 방식**: 없음 (환경변수 자체가 저장소)
- **키 노출 방지 전략**: 백엔드에서만 접근 (프론트엔드에 키 절대 노출 안 함, 모든 LLM 호출은 백엔드가 대행)

### 환경변수 명세

```env
# === 필수 ===
DATABASE_URL=postgresql://user:password@localhost:5432/ai_office
REDIS_URL=redis://localhost:6379
ACCESS_CODE=your-access-code          # 로그인 접근 코드
JWT_SECRET=your-jwt-secret-key        # JWT 서명 키 (32자+ 랜덤 문자열)

# === LLM API 키 (사용할 프로바이더만 설정) ===
ANTHROPIC_API_KEY=sk-ant-...          # Claude (Haiku/Sonnet/Opus)
OPENAI_API_KEY=sk-...                 # GPT-4o
GOOGLE_AI_API_KEY=...                 # Gemini
LITELLM_API_KEY=sk-litellm-...       # LiteLLM Proxy 마스터 키 (선택)

# === LiteLLM Proxy ===
LITELLM_PROXY_URL=http://localhost:4000  # LiteLLM Proxy 엔드포인트

# === 선택 ===
NODE_ENV=production                   # production | development
PORT=3000                            # Fastify 서버 포트
# WS_PORT는 사용하지 않음 — @fastify/websocket이 Fastify와 동일 포트(PORT)에서 WebSocket 처리
OLLAMA_BASE_URL=http://localhost:11434 # Ollama 로컬 모델
CORS_ORIGIN=http://localhost:5173      # 허용 Origin (쉼표로 복수 지정: http://localhost:5173,https://your-tunnel.trycloudflare.com)
UPLOAD_DIR=./uploads                  # 파일 업로드 저장 경로
UPLOAD_MAX_SIZE_MB=50                 # 파일 업로드 최대 크기 (MB)
LOG_LEVEL=info                        # Pino 로그 레벨
```

### REST API Rate Limiting

Cloudflare Tunnel로 외부 접속이 가능하므로 API 자체에도 Rate Limiting 적용:

| 엔드포인트 그룹 | 제한 | 비고 |
|----------------|------|------|
| `POST /api/auth/login` | 5회/분 | 브루트포스 방지 |
| `POST /api/chat/send` | 30회/분 | 채팅 폭주 방지 |
| 파일 업로드 (`POST /api/projects/:id/files`) | 10회/분 | 디스크 보호 |
| 기타 POST/PATCH/DELETE | 60회/분 | 일반 쓰기 제한 |
| GET 엔드포인트 | 120회/분 | 읽기 제한 |

- **구현**: `@fastify/rate-limit` 플러그인 (Redis 기반 분산 카운터)
- **응답**: 제한 초과 시 `429 Too Many Requests` + `Retry-After` 헤더
- **단일 사용자 시스템이지만** Cloudflare Tunnel 외부 노출 + 자동화 스크립트 보호 목적

### 보안 체크리스트

- [x] CORS 설정 범위 정의
  - 허용 origin: `http://localhost:5173` (Vite dev), 프로덕션 도메인, Cloudflare Tunnel 도메인
  - 허용 메서드: `GET, POST, PATCH, DELETE, OPTIONS`
  - 허용 헤더: `Content-Type, Authorization`
  - credentials: `true` (JWT 쿠키/헤더 전달)
  - Fastify 플러그인: `@fastify/cors`
- [x] CSRF 보호 필요 여부 — JWT Bearer 토큰 방식이므로 CSRF 불필요 (쿠키 미사용)
- [x] Rate limiting 정책 — LLM 프로바이더 Rate Limiting + REST API Rate Limiting (`@fastify/rate-limit`)
- [x] 입력 값 검증 전략
- [x] 에러 메시지에서 민감정보 제거 — 에러 응답에 `INTERNAL_ERROR` 코드 사용, 스택 트레이스/DB 쿼리/API 키 미포함, 상세 에러는 서버 로그(Pino)에만 기록
- [x] 파일 업로드 보안 — UUID 파일명, MIME 검증 + Magic byte 검증, 크기 제한

---

## API 설계

### 프로토콜

- **API 스타일**: REST (Zod 스키마 검증 + Drizzle 타입 연동)
- **실시간 이벤트**: WebSocket
  - **인증**: 연결 시 query param으로 JWT 전달 (`ws://host/ws?token=<JWT>`)
    - ⚠️ URL 내 토큰은 서버 로그·브라우저 히스토리에 기록될 수 있으나, 단일 사용자 + 로컬/Tunnel 환경이므로 수용. 프로덕션 다중 사용자 전환 시 Sec-WebSocket-Protocol 헤더 방식으로 교체 필요
  - **Heartbeat**: 서버 → 클라이언트 30초 간격 ping, 3회 미응답 시 연결 종료
  - **다중 탭 지원**: 동일 사용자의 복수 WebSocket 연결 허용 (단일 사용자이므로 제한 불필요), 모든 연결에 동일 이벤트 브로드캐스트
  - **재연결**: 클라이언트 자동 재시도 (지수 백오프 1초→2초→4초, 최대 30초)
  - **이벤트 갭 복구**: 재연결 시 누락 이벤트 보정
    - 서버: 각 이벤트에 단조 증가 `seq` 번호 부여 (Redis INCR — 서버 재시작 시에도 단조 증가 보장, 메모리 카운터 미사용)
    - Redis 유실 시: full_refresh 발행 (seq 복구 불가 → 클라이언트에 `system:full_refresh` 이벤트)
    - 클라이언트: 마지막 수신한 `seq`를 로컬 저장 → 재연결 시 `ws://host/ws?token=<JWT>&lastSeq=<N>`으로 전달
    - 서버: `lastSeq` 이후 이벤트를 Redis 리스트에서 조회하여 일괄 전달 (최대 1,000건, 초과 시 full refresh 안내)
    - 이벤트 버퍼: Redis LIST에 최근 1시간분 이벤트 보관 → 1시간 초과 시 TTL로 자동 정리
    - 1시간 이상 오프라인: `lastSeq` 기반 복구 불가 → 클라이언트에 `system:full_refresh` 이벤트 전송 → bootstrap API 재호출

### 주요 엔드포인트

#### 채팅

```
POST   /api/chat/send              — 메시지 전송 (auto-route 또는 direct agent 지정, 최대 10,000자)
       Body: {
         projectId: string,          // 필수 — 대상 프로젝트
         content: string,            // 필수 — 메시지 내용 (최대 10,000자)
         channel: "general"|"direct", // 선택 — 기본 "general"
         targetAgentId?: string,     // channel="direct"일 때 필수 — 대화 상대 에이전트
         metadata?: {                // 선택
           mentionedAgentIds?: string[],  // @멘션 에이전트 목록
           fileRefs?: string[]            // [file:UUID] 참조 목록
         }
       }
       Response: { success, data: ChatMessage, error }
       동작:
         - channel="general" + targetAgentId 미지정 → Secretary auto-route
         - channel="direct" + targetAgentId 지정 → 해당 에이전트에 직접 전달
         - targetAgentId가 offline → VALIDATION_ERROR
GET    /api/chat/:projectId        — 프로젝트 채팅 이력 조회
       Query: ?cursor=<UUID>&limit=50&direction=backward
       - cursor: 기준 메시지 ID (미지정 시 최신부터)
       - limit: 1~100, 기본 50
       - direction: backward(과거 방향, 기본) | forward(미래 방향)
       - 응답: { data: ChatMessage[], meta: { nextCursor, hasPrev, hasNext } }
       - cursor 기반 페이지네이션 (offset 방식은 실시간 삽입 시 중복/누락 발생)
GET    /api/chat/:projectId/messages/:agentId — 특정 에이전트와의 Direct Chat 이력 (동일 페이지네이션)
DELETE /api/chat/:projectId        — 프로젝트 채팅 이력 삭제
       Query: ?confirm=true (필수) — 실수 방지, confirm 미전달 시 400 반환
GET    /api/chat/:projectId/search — 프로젝트 내 메시지 검색
       Query: ?q=키워드&limit=20 — PostgreSQL ILIKE 검색, 결과에 전후 메시지 1개씩 포함
DELETE /api/chat/messages/:id      — 사용자 메시지 삭제 (sender_type='user'만 허용, content를 "[삭제된 메시지]"로 대체)
```

#### 프로젝트

```
POST   /api/projects               — 프로젝트 생성
GET    /api/projects               — 프로젝트 목록 (status 필터)
GET    /api/projects/:id           — 프로젝트 상세 (팀, 작업 요약 포함)
PATCH  /api/projects/:id           — 프로젝트 수정 (이름, 설명, 상태, 파이프라인, 복구)
       파이프라인 승인: { pipelineStepStatus: "approved" } → 다음 단계 자동 진행 (APPROVAL_GATE)
       파이프라인 리비전: { pipelineStepStatus: "revision_requested", feedback: "..." }
       복구: { restore: true } → deleted_at을 NULL로 리셋 (소프트 딜리트 복구)
DELETE /api/projects/:id           — 프로젝트 소프트 딜리트 (deleted_at 설정, 데이터 보존)
       → 관련 작업/채팅/파일은 삭제되지 않음 (프로젝트 복구 시 함께 복구)
       → 30일 후 배치 하드 딜리트 시 cascade 적용
```

#### 프로젝트 파일

```
POST   /api/projects/:id/files     — 파일 업로드 (최대 50MB, 허용: 텍스트/이미지/PDF/ZIP)
       보안:
         1. 파일명을 UUID로 대체 저장 (path traversal 방지), 원본 파일명은 DB `filename` 컬럼에만 보관
         2. MIME type 검증 + Magic byte 검증 (file-type 라이브러리) — 확장자 변조 방지
         3. 허용 MIME 화이트리스트: text/*, image/png, image/jpeg, image/gif, image/webp,
            application/pdf, application/zip, application/json
         4. 실행 파일 차단: .exe, .sh, .bat, .cmd, .ps1 등
GET    /api/projects/:id/files     — 프로젝트 파일 목록
GET    /api/files/:fileId/download — 파일 다운로드
       Content-Disposition: attachment (브라우저 직접 실행 방지)
       Content-Type은 DB mime_type 기준 (X-Content-Type-Options: nosniff 포함)
DELETE /api/files/:fileId          — 파일 삭제
```

#### 에이전트

```
POST   /api/agents                 — 에이전트 생성 (커스텀 에이전트)
GET    /api/agents                 — 에이전트 목록 (상태, 역할 필터)
GET    /api/agents/:id             — 에이전트 상세 (스킬, 스탯 포함)
PATCH  /api/agents/:id             — 에이전트 설정 변경 (이름, 성격, 모델, 상태)
       Status 전환 제한: 사용자가 API로 변경 가능한 상태는 idle ↔ offline만 허용
       working/meeting/learning은 시스템 전환 전용 → 수동 변경 시 VALIDATION_ERROR 반환
DELETE /api/agents/:id             — 에이전트 삭제
GET    /api/agents/:id/stats       — 에이전트 스킬 통계 조회
GET    /api/agents/:id/history     — 에이전트 작업 이력 조회
```

#### 작업 (Tasks)

```
POST   /api/tasks                  — 작업 생성
GET    /api/tasks?projectId=&status= — 작업 목록 (프로젝트, 상태, 에이전트 필터)
       Query: ?page=1&limit=20 (offset 기반 페이지네이션, 기본 20, 최대 100)
GET    /api/tasks/:id              — 작업 상세 (서브태스크, 이벤트 이력 포함)
PATCH  /api/tasks/:id              — 작업 수정 (상태, 배정 에이전트 변경)
DELETE /api/tasks/:id              — 작업 삭제
POST   /api/tasks/:id/approve      — 작업 결과 승인 (👍)
POST   /api/tasks/:id/reject       — 작업 결과 거절 (👎) + 피드백
POST   /api/tasks/:id/delegate     — 다른 에이전트에 작업 위임
       Body: { toAgentId: string, reason?: string }
       검증: toAgentId 에이전트가 offline이면 VALIDATION_ERROR ("대상 에이전트가 오프라인 상태입니다")
       동작: 1) 기존 에이전트 배정 해제 (status → 'pending', 기존 에이전트 → idle)
             2) error_count를 0으로 리셋 (새 에이전트는 fresh start)
             3) 새 에이전트 배정 (status → 'assigned')
             4) 이전 시도의 에러 컨텍스트(last_error)를 새 에이전트 프롬프트에 주입 (last_error는 리셋하지 않음 — 참조용 보존)
             5) task:delegated 이벤트 발행
             6) 양쪽 에이전트에 채팅 알림 (위임 사유 포함)
GET    /api/tasks/:id/events       — 작업 이벤트 타임라인
```

#### 팀

```
POST   /api/teams                  — 팀 생성 (프로젝트, 리드, 멤버 지정)
GET    /api/teams                  — 팀 목록
GET    /api/teams/:id              — 팀 상세 (멤버, 미팅 스케줄 포함)
PATCH  /api/teams/:id              — 팀 수정 (이름, 리드, 미팅 스케줄)
DELETE /api/teams/:id              — 팀 해산
POST   /api/teams/:id/members      — 팀 멤버 추가
DELETE /api/teams/:id/members/:agentId — 팀 멤버 제거
POST   /api/teams/auto-form?projectId= — 프로젝트 요구사항 기반 최적 팀 구성 제안 (생성하지 않고 제안만 반환)
       → 응답: { suggestedName, suggestedLead: { agentId, reason }, suggestedMembers: [{ agentId, role, reason }] }
       → 사용자가 제안 확인 후 `POST /api/teams`로 실제 생성
```

#### 미팅

```
POST   /api/meetings               — 미팅 생성 (수동 트리거)
       Body: { type: "peer_review"|"brainstorm"|"stand_up"|"retrospective",
               projectId: string,                    // 필수
               teamId?: string,                      // 팀 소속 미팅 시 지정 (Stand-up, Retrospective)
               agenda: string,                       // 필수 — 회의 안건
               participantIds: string[],             // 필수 — 참여 에이전트 ID 목록 (최소 2명)
               maxRounds?: number }                  // 선택 — 미지정 시 유형별 기본값 적용
       검증:
         - participantIds 중 offline 에이전트 포함 시 → VALIDATION_ERROR ("오프라인 에이전트는 미팅에 참여할 수 없습니다")
         - 참여자 수 > 회의실 capacity 시 → VALIDATION_ERROR ("회의실 수용 인원을 초과합니다")
         - facilitator: teamId 지정 시 해당 팀 리드, 미지정 시 participantIds 첫 번째 에이전트
GET    /api/meetings?projectId=    — 미팅 목록 (프로젝트, 타입, 상태 필터)
       Query: ?page=1&limit=20 (offset 기반 페이지네이션, 기본 20, 최대 100)
GET    /api/meetings/:id           — 미팅 상세 (transcript, decisions, actionItems 포함)
POST   /api/meetings/:id/start     — 미팅 시작
POST   /api/meetings/:id/cancel    — 미팅 취소
GET    /api/meetings/:id/transcript — 미팅 발언 기록 조회
```

#### LLM 설정

> **API 키 관리**: 환경변수(`.env`)에서만 관리. 설정 페이지에서는 프로바이더 연결 상태 확인 및 테스트만 가능. 키 추가/변경 시 `.env` 수정 후 서버 재시작 필요.

```
GET    /api/llm/providers              — 설정된 프로바이더 목록 + 연결 상태 (키 유무, 마스킹 표시)
POST   /api/llm/providers/:provider/test — 프로바이더 연결 테스트 (간단한 ping 요청)
GET    /api/llm/usage                 — 사용량 조회 (일별, 프로바이더별, 모델별)
GET    /api/llm/usage/today           — 오늘 사용량 + 잔여 예산
PATCH  /api/llm/providers/:provider/settings — 프로바이더 Rate Limit 설정 변경
       Body: { rpmLimit?: number, tpmLimit?: number, internalRatio?: number, maxConcurrent?: number, isEnabled?: boolean }
       → provider_settings 테이블 업데이트 + provider:settings_changed 이벤트 발행
GET    /api/llm/pricing                    — 모델별 단가 목록 조회
PATCH  /api/llm/pricing/:model             — 모델 단가 수정
       Body: { inputCostPerMillion?: number, outputCostPerMillion?: number }
       → model_pricing 테이블 업데이트
```

#### 비용 관리

```
GET    /api/budget                  — 예산 설정 조회
PATCH  /api/budget                  — 예산 설정 변경 (일일 한도, 임계값 등)
POST   /api/budget/reset            — 예산 수동 리셋
GET    /api/budget/report?period=   — 비용 리포트 (일/주/월, 모델별/에이전트별 집계)
```

#### 시스템

```
GET    /api/system/health           — 서버 헬스체크
       응답: { status: "ok"|"degraded"|"critical", uptime: number,
               services: { postgres: "up"|"down", redis: "up"|"down" },
               diskUsage: { uploadsDirBytes: number, warningThresholdBytes: number } }
       판정 기준:
         ok       — PostgreSQL ✅ + Redis ✅
         degraded — PostgreSQL ✅ + Redis ❌ (큐 비활성, 채팅/대시보드는 DB 직접 조회로 동작)
         critical — PostgreSQL ❌ (모든 쓰기 작업 거부, 읽기도 불가)
       검사 방법: PostgreSQL `SELECT 1`, Redis `PING` (캐시된 결과, 30초 간격 갱신)
GET    /api/system/bootstrap        — 앱 초기 로드용 배치 API (아래 참조)
GET    /api/system/queue            — BullMQ 큐 상태 (대기/처리중/완료/DLQ 수)
       응답: { waiting, active, completed, failed, deadLetter }
       # 프로바이더 상태는 GET /api/llm/providers로 통합 — 중복 엔드포인트 방지
GET    /api/system/queue/dlq       — DLQ 작업 목록 (상세 포함)
POST   /api/system/queue/dlq/:jobId/retry  — DLQ 작업 수동 재시도
DELETE /api/system/queue/dlq/:jobId        — DLQ 작업 삭제
```

### 실시간 이벤트 목록

```
# 에이전트
agent:created           — 새 에이전트 생성 (커스텀 에이전트 추가 시)
agent:deleted           — 에이전트 삭제 (다중 탭 동기화, 캔버스에서 캐릭터 제거)
agent:status_changed    — 에이전트 상태 변경 (idle→working 등)
agent:level_up          — 에이전트 스킬 레벨업
agent:updated           — 에이전트 설정 변경 (이름, 성격, 모델, 캐릭터 등 — 다중 탭 동기화)
agent:error             — 에이전트 에러 발생 (캔버스 에러 애니메이션 트리거, 작업 중 에러 시 task:failed와 동시 발행, 3회 반복 시 task:escalated 후속 발행)

# 작업
task:created            — 새 작업 생성 (서브태스크 포함)
task:assigned           — 작업 에이전트 배정
task:progress           — 작업 진행 업데이트
task:completed          — 작업 완료
task:failed             — 작업 실패
task:approved           — 사용자가 작업 결과 승인 (👍) → 스킬 성장 트리거
task:rejected           — 사용자가 작업 결과 거절 (👎) → 피드백 포함
task:delegated          — 작업이 다른 에이전트에 위임됨
task:retried            — 작업 재시도 (에러 후 재실행)
task:review_requested   — 작업 리뷰 요청 (피어 리뷰 트리거)
task:escalated          — 에러 반복으로 사용자 에스컬레이션
task:paused             — 프로젝트 일시정지로 작업 보류됨
task:resumed            — 프로젝트 재개로 작업 재시작됨

# 채팅
chat:new_message        — 새 채팅 메시지
chat:agent_typing       — 에이전트 응답 생성 중

# 미팅
meeting:scheduled       — 미팅 예약됨
meeting:started         — 미팅 시작
meeting:utterance       — 미팅 중 에이전트 발언 (실시간 transcript)
meeting:ended           — 미팅 종료 (요약 포함)
meeting:cancelled       — 미팅 취소

# 예산/비용
budget:warning          — 예산 경고 임계값 도달 (80%)
budget:exceeded         — 예산 차단 임계값 도달 (100%)
budget:updated          — 예산 설정 변경 (일일 한도, 임계값 등 — 다중 탭 동기화)
budget:reset            — 예산 리셋 완료

# 프로젝트
project:created         — 새 프로젝트 생성
project:updated         — 프로젝트 수정 (이름, 설명, 상태 변경 포함)
project:deleted         — 프로젝트 삭제 (소프트 딜리트)
project:pipeline_changed — 파이프라인 단계/상태 변경
project:file_uploaded   — 프로젝트 파일 업로드 (다중 탭 동기화)
project:file_deleted    — 프로젝트 파일 삭제 (다중 탭 동기화)

# 팀
team:created            — 새 팀 생성
team:updated            — 팀 수정 (이름, 리드, 스케줄 변경)
team:disbanded          — 팀 해산
team:member_added       — 팀 멤버 추가
team:member_removed     — 팀 멤버 제거

# 큐/시스템
queue:status            — BullMQ 큐 상태 변경 (대기/처리중 수)
queue:dlq_added         — Dead Letter Queue에 실패 작업 진입 (재시도 초과)
provider:rate_limited   — LLM 프로바이더 Rate Limit 도달
provider:cooldown       — 프로바이더 쿨다운 시작/종료
provider:settings_changed — 프로바이더 Rate Limit 설정 변경 (PATCH /api/llm/providers/:provider/settings)
system:offline          — 서버의 외부 인터넷 연결 끊김 감지 (LLM 프로바이더 접근 불가, 클라이언트-서버 WebSocket은 정상)
                          감지 방법: 60초 간격으로 활성화된 LLM 프로바이더 중 1개에 경량 ping (HEAD 요청)
                          판정: 모든 외부 프로바이더 ping 실패 시 offline 판정 (Ollama 로컬은 제외)
                          2회 연속 실패 시 이벤트 발행 (일시적 네트워크 지연과 구분)
system:reconnected      — 서버의 외부 인터넷 연결 복구
                          판정: offline 상태에서 프로바이더 ping 1회 성공 시 복구 판정
system:server_restart   — 서버 graceful shutdown 시작 (클라이언트 자동 재연결 모드 진입)
system:full_refresh     — 1시간+ 오프라인 후 재연결 시 bootstrap API 재호출 요청
```

#### WebSocket 이벤트 크기 제한

| 항목 | 제한 | 비고 |
|------|------|------|
| 단일 이벤트 최대 크기 | 64KB | 초과 시 `content` 필드 truncate + `[truncated]` 표시 |
| `meeting:utterance` content | 최대 10,000자 | 발언 길이 제한 (LLM max_tokens로 제어) |
| `task:completed` result | 최대 50,000자 (JSON 직렬화 기준) | 초과 시 summary만 포함, 상세는 `GET /api/tasks/:id`로 조회 |
| `chat:agent_typing` chunk | 최대 200자/청크 | 스트리밍 토큰 단위 전달 |
| 이벤트 버퍼 (Redis LIST) | 최대 10,000건 또는 1시간 | TTL 기반 자동 정리 |

- 대형 페이로드가 예상되는 이벤트(`task:completed`, `meeting:ended`)는 요약만 WebSocket으로 전달, 전체 데이터는 REST API로 조회 유도
- 클라이언트: 64KB 초과 메시지 수신 시 파싱 실패 → `system:full_refresh` 요청으로 폴백

#### 이벤트 페이로드 스키마

```typescript
// 공통 래퍼
interface WsEvent<T = unknown> {
  event: string;          // 이벤트명 (예: "agent:status_changed")
  seq: number;            // 단조 증가 시퀀스 번호 (Redis INCR) — 이벤트 갭 복구에 사용
  data: T;
  timestamp: string;      // ISO8601
}

// --- 에이전트 ---
// agent:created
{ agent: { id: string; name: string; role: string; status: string } }
// agent:deleted
{ agentId: string; name: string; reassignedTasks: number }  // 재배정 필요 작업 수
// agent:updated
{ agentId: string; changes: Record<string, unknown> }  // 변경된 필드만 (name, personality, llmModel, characterConfig 등)
// agent:status_changed
{ agentId: string; prev: AgentStatus; next: AgentStatus; taskId?: string }
// agent:level_up
{ agentId: string; skillType: string; prevLevel: string; newLevel: string }
// agent:error
{ agentId: string; taskId?: string; errorCode: string; message: string }

// --- 작업 ---
// task:created
{ task: { id: string; projectId: string; title: string; parentTaskId?: string; createdBy: "user"|"agent" } }
// task:assigned
{ taskId: string; agentId: string; agentName: string }
// task:progress
{ taskId: string; agentId: string; progress: number; message?: string }  // progress: 0-100
// task:completed
{ taskId: string; agentId: string; result: object }
// task:failed
{ taskId: string; agentId: string; errorCount: number; lastError: string }
// task:approved
{ taskId: string; agentId: string; skillType: string }  // 승인 → 해당 스킬 숙련도 증가
// task:rejected
{ taskId: string; agentId: string; feedback: string }    // 거절 → 피드백 전달
// task:delegated
{ taskId: string; fromAgentId: string; toAgentId: string; reason?: string }
// task:retried
{ taskId: string; agentId: string; attempt: number; prevError: string }
// task:review_requested
{ taskId: string; agentId: string; reviewerAgentId: string; meetingId?: string }
// task:escalated
{ taskId: string; agentId: string; reason: string; suggestion: string }
// task:paused
{ taskId: string; projectId: string; reason: "project_paused" }
// task:resumed
{ taskId: string; projectId: string; reason: "project_resumed" }

// --- 채팅 ---
// chat:new_message
{ message: { id: string; projectId: string; agentId?: string; senderType: "user"|"agent"|"system"; channel: "general"|"direct"; targetAgentId?: string; content: string; metadata?: object } }
// chat:agent_typing
{ projectId: string; agentId: string; isTyping: boolean; chunk?: string }
// isTyping=true + chunk: 스트리밍 중 토큰 청크 전달
// isTyping=true + chunk 없음: 타이핑 시작 신호
// isTyping=false: 타이핑 완료 (스트리밍 종료)

// --- 미팅 ---
// meeting:scheduled
{ meetingId: string; type: string; projectId: string; scheduledAt: string; participants: string[] }
// meeting:started
{ meetingId: string; facilitatorId: string; agenda: string }
// meeting:utterance
{ meetingId: string; agentId: string; round: number; content: string; utteranceType: string }
// meeting:ended
{ meetingId: string; summary: string; decisions: string[]; actionItems: object[] }
// meeting:cancelled
{ meetingId: string; reason?: string }

// --- 프로젝트 ---
// project:created
{ project: { id: string; name: string; status: string } }
// project:updated
{ projectId: string; changes: Record<string, unknown> }  // 변경된 필드만
// project:deleted
{ projectId: string }
// project:pipeline_changed
{ projectId: string; step: number | null; stepStatus: string | null }
// project:file_uploaded
{ projectId: string; file: { id: string; filename: string; mimeType: string; sizeBytes: number } }
// project:file_deleted
{ projectId: string; fileId: string }

// --- 팀 ---
// team:created
{ team: { id: string; name: string; projectId: string; leadAgentId: string | null } }
// team:updated
{ teamId: string; changes: Record<string, unknown> }
// team:disbanded
{ teamId: string; projectId: string }
// team:member_added
{ teamId: string; agentId: string; agentName: string }
// team:member_removed
{ teamId: string; agentId: string; agentName: string }

// --- 예산 ---
// budget:updated
{ changes: Record<string, unknown> }  // 변경된 설정 필드 (dailyLimitUsd, warningThreshold 등)
// budget:warning
{ currentUsage: number; dailyLimit: number; percentage: number }
// budget:exceeded
{ currentUsage: number; dailyLimit: number; stoppedTasks: number }
// budget:reset
{ previousUsage: number; dailyLimit: number }  // dailyLimit: 현재 유지되는 일일 한도

// --- 큐/시스템 ---
// queue:status
{ waiting: number; active: number; completed: number; failed: number; deadLetter: number }
// queue:dlq_added
{ taskId: string; agentId: string; attempts: number; lastError: string }
// provider:rate_limited
{ provider: string; retryAfterMs: number }
// provider:cooldown
{ provider: string; action: "start"|"end"; durationMs?: number }
// provider:settings_changed
{ provider: string; changes: Record<string, unknown> }  // 변경된 설정 필드 (rpmLimit, tpmLimit 등)
// system:server_restart
{ reason: "deploy" | "restart" | "memory_limit"; estimatedDowntimeMs: number }
// system:offline / system:reconnected
{ detectedAt: string }
// system:full_refresh
{ reason: "seq_gap_exceeded" | "offline_too_long"; lastSeq: number }
```

### 응답 포맷

#### 성공 응답

```json
{
  "success": true,
  "data": {},
  "error": null,
  "meta": {
    "total": 0,
    "page": 1,
    "limit": 20
  }
}

// cursor 기반 페이지네이션 (채팅 등 실시간 데이터)
{
  "success": true,
  "data": [],
  "error": null,
  "meta": {
    "nextCursor": "uuid-or-null",
    "hasPrev": false,
    "hasNext": true
  }
}
```

#### 에러 응답

```json
{
  "success": false,
  "data": null,
  "error": {
    "code": "AGENT_NOT_FOUND",
    "message": "에이전트를 찾을 수 없습니다.",
    "details": {}
  },
  "meta": null
}
```

#### 주요 에러 코드

| 코드 | HTTP | 설명 |
|------|------|------|
| `VALIDATION_ERROR` | 400 | Zod 스키마 검증 실패 (details에 필드별 에러) |
| `UNAUTHORIZED` | 401 | 인증 실패 (JWT 만료/무효) |
| `NOT_FOUND` | 404 | 리소스를 찾을 수 없음 |
| `BUDGET_EXCEEDED` | 402 | 일일 예산 초과 (Retry-After 헤더 없음, 예산 리셋 시각 body에 포함) |
| `RATE_LIMITED` | 429 | LLM 프로바이더 Rate Limit 도달 |
| `LLM_TIMEOUT` | 504 | LLM 응답 타임아웃 |
| `LLM_ERROR` | 502 | LLM 프로바이더 에러 |
| `INTERNAL_ERROR` | 500 | 서버 내부 에러 (민감정보 미포함) |

---

## 2D 오피스 엔진 통합

### pixel-agents-main 분석

- **프로젝트 경로**: `D:\나만의회사\pixel-agents-main\pixel-agents-main`
- **원래 용도**: VS Code 익스텐션 (Claude Code 에이전트 시각화)
- **기존 엔진 기술 스택**: 순수 Canvas API (PixiJS/Phaser 미사용, 직접 픽셀 드로잉)
- **기존 엔진 언어**: TypeScript
- **주요 구조**:
  - `webview-ui/src/office/engine/` — 게임 루프, 렌더러, 캐릭터 상태머신
  - `webview-ui/src/office/sprites/` — 스프라이트 데이터, 캐싱
  - `webview-ui/src/office/layout/` — 타일맵, 가구, 경로찾기(BFS)
  - `webview-ui/src/office/colorize.ts` — HSV 팔레트 스왑
  - `public/assets/` — PNG 스프라이트 에셋 (캐릭터, 가구, 바닥, 벽)

### 재사용 범위

원칙: 렌더링 코드만 Canvas API → PixiJS로 재작성. 순수 로직/데이터 구조/에셋은 최대한 재사용.

| 기능 | 재사용 | 새로 구현 | 비고 |
|------|--------|----------|------|
| Canvas 렌더링 | - | PixiJS로 전면 재작성 | Canvas API → PixiJS 씬 그래프 전환 |
| 캐릭터 스프라이트 에셋 | **에셋 재사용** | 로더만 새로 | PNG 에셋 그대로, PixiJS 로더로 교체 |
| HSV 색상 변환 | **로직 그대로** | - | `colorize.ts` 순수 수학 연산 |
| 가구 카탈로그 시스템 | **구조 + 에셋** | - | manifest.json 포맷, 회전 그룹, 미러 변형 |
| 레이아웃 직렬화 포맷 | **구조 그대로** | - | OfficeLayout 타입 재사용 |
| 캐릭터 이동/길찾기 | **로직 그대로** | 래퍼만 새로 | BFS 알고리즘 렌더러 무관 |
| 의자 할당 로직 | **로직 그대로** | - | 좌석 매핑, 점유 상태 순수 로직 |
| 상태별 애니메이션 | **상태머신 참고** | PixiJS 애니메이션으로 | IDLE/WALK/TYPE 상태 구조 참고 |
| 애니메이션 타이밍 상수 | **값 그대로** | - | 타이핑 0.3초, 걷기 0.15초, 방황 1~3초 |
| 에디터 모드 | **UX 패턴 참고** | PixiJS UI로 | 타일 페인팅, 가구 배치/삭제/회전 |
| 말풍선/이펙트 | **디자인 참고** | PixiJS로 새로 | PixiJS 파티클/필터로 구현 |
| 회의실 시스템 | - | 새로 구현 | 기존에 없음. 미팅 시 에이전트 회의실 이동 로직 신규 |

### 캔버스 렌더링 성능

| 항목 | 목표 | 비고 |
|------|------|------|
| FPS | 30fps 이상 (에이전트 12명 동시 렌더링) | PixiJS WebGL 렌더러 기본 성능 |
| 스프라이트시트 | 단일 텍스처 아틀라스로 통합 (드로우콜 최소화) | PixiJS Spritesheet 로더 사용 |
| 애니메이션 | requestAnimationFrame 기반 게임 루프 | pixel-agents-main 패턴 유지 |
| 메모리 | 텍스처 캐싱 + 미사용 텍스처 자동 해제 | PixiJS Assets 캐시 API |
| 오프스크린 최적화 | 뷰포트 밖 에이전트 업데이트 주기 감소 (1/4 빈도) | 가시 영역 판정 후 틱 스킵 |

- 에이전트 12명이 기본 상한 (좌석 수 기반) — 성능 문제 발생 시 좌석 추가를 제한
- WebSocket 이벤트 고빈도 구간 (`task:progress` 연속 발생): 프론트에서 **100ms 디바운스** 적용하여 렌더링 부하 방지

### 엔진-백엔드 통신

- **인터페이스 방식**: 이벤트 기반
  - 기존: VS Code 메시지 API → 우리: WebSocket 이벤트
  - 에이전트 상태 변경, 작업 진행, 미팅 시작/종료 등을 WebSocket으로 프론트에 푸시
- **상태 동기화 주기**: 변경 시에만 (폴링 없음, 이벤트 드리븐)

---

## 테스트 & 품질

### 테스트 전략

- **유닛/통합 테스트**: Vitest (Vite 네이티브, 프론트엔드/백엔드 도구 통일)
- **API 테스트**: Fastify 내장 `inject()` 메서드 (Supertest 불필요)
- **E2E 테스트**: Playwright (크로스 브라우저, Canvas 요소 테스트 가능)
- **목표 커버리지**: 80% (핵심 로직 집중, UI/렌더링 제외)

### 테스트 범위 우선순위

| 우선순위 | 대상 | 이유 | 테스트 유형 |
|---------|------|------|-----------|
| **필수** | LLM 큐잉/재시도/예산 로직 | 비용 직결, 버그 시 과금 폭주 | 유닛 |
| **필수** | 교착감지/에러 반복 방지 | 에이전트 무한루프 방지 | 유닛 |
| **필수** | 레벨/자율범위 계산 | 잘못되면 에이전트가 허용 범위 초과 | 유닛 |
| 권장 | API 엔드포인트 | Fastify inject()로 저비용 테스트 | 통합 |
| 권장 | DB 쿼리 (Drizzle) | 스키마 변경 시 회귀 방지 | 통합 |
| 선택 | 프론트 컴포넌트 | UI 변경 잦아서 ROI 낮음 | 유닛 |
| 선택 | PixiJS 렌더링 | Canvas 테스트 복잡, 수동 확인이 효율적 | E2E/수동 |

### CI/CD 파이프라인

- **없음** — 로컬에서 `npm test` 수동 실행, 배포는 PM2 수동 restart

---

## 로깅 & 모니터링

- **서버 로그**: Pino (Fastify 내장, 추가 설치 불필요)
  - PM2가 stdout/stderr 자동 수집 → `~/.pm2/logs/`에 파일 저장
  - 로그 레벨: `info` (운영/개발 동일, 개인 프로젝트)

- **에러 트래킹**: 없음 (Pino 로그 + PM2 로그 파일로 충분)

- **LLM 호출 로깅**: 메타데이터 + 요청/응답 본문 전체 기록
  - 기록 항목: 모델명, 토큰 수(input/output), 비용, 레이턴시, 상태코드, 에이전트ID, 작업ID, 프롬프트/응답 본문
  - 저장: DB 테이블 (`llm_call_logs`)
  - 보관: 10일 후 자동 삭제 (pg_cron 또는 앱 레벨 배치)

- **비용 모니터링 대시보드**: 내장 (비용 관리 페이지와 통합)
  - `llm_call_logs` 테이블 집계 → 실시간 사용량 / 잔여 예산 / 프로바이더별 소비 비율

- **인프라 장애 감지**:

  | 대상 | 감지 방법 | 장애 시 동작 |
  |------|----------|-------------|
  | PostgreSQL | Drizzle 쿼리 실패 감지 + 헬스체크 (30초 간격 `SELECT 1`) | `system:health` 응답 `degraded` + 사용자 알림, 모든 쓰기 작업 거부 |
  | Redis | BullMQ 연결 이벤트 (`error`, `close`) | 큐 작업 중단 + 사용자 알림, 채팅/대시보드는 DB 직접 조회로 폴백 |
  | LLM 프로바이더 | 기존 재시도/폴백 로직 | provider:rate_limited / provider:cooldown 이벤트 |

- **Bootstrap API 성능**: 프로젝트/에이전트 증가 시 응답 크기 관리
  - 프로젝트 목록은 요약만 포함 (작업 목록 제외, 활성 프로젝트만 상세)
  - 에이전트 AgentStats는 경량 버전 (taskThroughput, qualityScore만)
  - 응답 크기가 1MB 초과 시 Pino 경고 로그 기록

---

## 백업 & 복구

### PostgreSQL 백업

| 전략 | 주기 | 보관 | 비고 |
|------|------|------|------|
| `pg_dump` 전체 백업 | 매일 02:00 (cron) | 최근 7일분 유지 | 압축 저장 (`pg_dump -Fc`) |
| WAL 아카이빙 | 사용하지 않음 | - | 개인 프로젝트, PITR 불필요 |

- 백업 경로: `./backups/db/` (환경변수 `BACKUP_DIR`로 변경 가능)
- 7일 초과 백업은 자동 삭제 (백업 스크립트 내 `find -mtime +7 -delete`)
- 복구: `pg_restore -d ai_office backup_file.dump`

### Redis 영속성

```
# redis.conf (docker-compose에서 마운트)
save 900 1          # 15분마다 1건 이상 변경 시 RDB 스냅샷
save 300 10         # 5분마다 10건 이상 변경 시 RDB 스냅샷
appendonly no        # AOF 비활성화 (BullMQ 큐는 유실 시 재생성 가능)
```

- Redis 데이터 유실 시 영향: BullMQ 대기 작업 소실 + Rate Limit 카운터 리셋 + 이벤트 버퍼 소실
- 복구: 서버 재시작 시 `llm_call_logs`에서 일일 사용량 재계산, 대기 작업은 DB `tasks` 테이블 status='pending'에서 재구성

### 재해 복구 절차

```
1. 서버 장애 발생 시:
   a. Docker 컨테이너 상태 확인 (docker-compose ps)
   b. PostgreSQL: 최신 pg_dump 복구 (pg_restore)
   c. Redis: 자동 RDB 복구 (Redis 재시작 시 자동 로드)
   d. Fastify 서버: PM2 자동 재시작 (pm2 resurrect)
   e. BullMQ 큐 상태 검증: GET /api/system/queue

2. 데이터 정합성 확인 (agents.current_task_id ↔ tasks.assigned_agent_id 양방향 검증 포함):
   a. 에이전트 → 작업 방향: working인데 current_task_id가 NULL인 에이전트 → idle 복귀
   b. 에이전트 → 작업 방향: current_task_id가 존재하지 않는 task를 참조 → current_task_id를 NULL + idle 복귀
   c. 작업 → 에이전트 방향: in_progress인데 assigned_agent_id가 NULL인 작업 → pending으로 되돌림
   d. 작업 → 에이전트 방향: assigned_agent_id 에이전트의 current_task_id가 해당 작업이 아닌 경우 → current_task_id 보정
   e. 예산 카운터: Redis 값과 llm_call_logs 집계 비교 → 불일치 시 DB 기준으로 Redis 리셋
   f. 미팅 상태: in_progress인데 시작 후 1시간 초과 미팅 → completed 강제 종료 (비정상 종료 복구)
```

---

## 기타

### 오프라인 모드

- **인터넷 끊김 시 동작**: 오피스 시각화만 유지
- **상세 동작**:
  - 2D 오피스 캔버스: 마지막 상태 기준으로 렌더링 유지 (에이전트 idle 표시)
  - 채팅: 메시지 전송 비활성화, "오프라인" 배너 표시
  - 진행 중 LLM 호출: 타임아웃으로 자연 실패 → BullMQ 큐에 재시도 대기
  - Ollama (로컬 모델): 로컬이므로 정상 동작 가능
- **재연결 시 복구 순서**:
  1. WebSocket 재연결 (자동 재시도, 지수 백오프 1초→2초→4초, 최대 30초)
  2. DB에서 에이전트 최신 상태 로드 → 캔버스 동기화
  3. BullMQ 큐에 대기 중이던 작업 자동 재개
  4. 오프라인 중 발생한 이벤트 일괄 전달 (채팅, 알림)

### 외부 접속

- **방식**: Cloudflare Tunnel (이미 사용 중)
- **용도**: 모바일/외부 네트워크에서 로컬 서버 접근
- **구성**: 로컬 Fastify 서버 → Cloudflare Tunnel → 외부 도메인
- **WebSocket**: Cloudflare Tunnel이 WebSocket 패스스루 지원 → 추가 설정 불필요

### 개발 환경 셋업

#### 초기 구동 절차

```bash
# 1. 인프라 (PostgreSQL + Redis + LiteLLM)
docker-compose up -d

# 2. 환경변수
cp .env.example .env
# .env에 ACCESS_CODE, JWT_SECRET, LLM API 키 설정

# 3. DB 마이그레이션 + 시드 데이터
npm run db:migrate     # drizzle-kit migrate
npm run db:seed        # 초기 데이터 삽입
```

#### 시드 데이터 (db:seed)

| 데이터 | 내용 | 비고 |
|--------|------|------|
| Secretary 에이전트 | 비서 에이전트 1명 자동 생성 (역할=secretary, 이름="비서") | 시스템 필수 |
| provider_settings | 프로바이더별 기본 행 4개 (anthropic, openai, google, ollama) | RPM/TPM 기본값 |
| budget_settings | scope='total' 기본 행 1개 (daily_limit_usd=15.00) | 기본 예산 |
| model_pricing | 주요 모델 단가 (Haiku 4.5 $0.80/$4, Sonnet 4.6 $3/$15, Opus 4.6 $15/$75, GPT-4o, Gemini Flash, Ollama $0) | 비용 계산 기준 |
| 기본 오피스 레이아웃 | 좌석 12개 + 회의실 2개 정의 | 고정 레이아웃 |

- 시드 스크립트는 **멱등적** — 이미 존재하면 건너뜀 (ON CONFLICT DO NOTHING)

### 데이터 마이그레이션

- **스키마 변경 전략**: Drizzle Kit (Drizzle ORM 내장 마이그레이션 도구)
  - `drizzle-kit generate` → SQL 마이그레이션 파일 자동 생성
  - `drizzle-kit migrate` → 적용

---

## 구현 단계

### Phase 1: 기반 구축

- 2D Office Engine 포크 (`pixel-agents-main`) 및 프로젝트 셋업
- SPA 기본 레이아웃 (Chat Panel + 2D Canvas + Dashboard)
- 데이터 모델 구현 (Agent, Team, Skill, Project, Task, ChatMessage 인터페이스)
- 기본 에이전트 캐릭터 렌더링 및 상태별 애니메이션 (idle/working/meeting/learning/offline)
- 에이전트-캐릭터 1:1 바인딩 시스템
- 채팅 패널 기본 UI (Direct Chat + Auto-Routed Chat 모드 전환)

### Phase 2: 런타임 오케스트레이터 + 채팅·프로젝트·작업 코어

- 채팅 시스템 (Direct Agent Chat, Auto-Routed Chat 모드)
- 비서 에이전트 (채팅 라우터) — 의도 분석, 역할 키워드 기반 자동 배정
- 에이전트 매처 로직 (역할, 스킬 숙련도, 가용성 기준)
- 프로젝트 관리 (CRUD, 라이프사이클, 프로젝트별 채팅 스코프)
- 작업 시스템 (생성/배정/진행/리뷰/완료 흐름, 작업 이력)
- 작업 실행 엔진 (LLM API 연동)
- 에이전트 상태 ↔ 2D 캔버스 동기화 (상태 변화 → 캐릭터 애니메이션)
- 워크스페이스 실시간 동기화 (Chat ↔ Canvas ↔ Dashboard 이벤트 연동)
- 에이전트 관리 대시보드 (카드 뷰, 상태 도트, 작업 진행률)
- 결과/이력 저장소

### Phase 3: Multi-LLM 라우팅

- LiteLLM 통합 (Claude, GPT, Gemini)
- 에이전트 역할 기반 자동 모델 선택
- Ollama 통합 (로컬/무료 작업)
- 프롬프트 캐싱 구현

### Phase 4: 에이전트 협업 & 팀

- 팀 생성/해산, 멤버 추가/제거
- 팀 리드 에이전트의 작업 분배 로직
- 미팅 시스템 (Peer Review, Brainstorm, Stand-up, Retrospective)
- 미팅 2D 시각화 (회의실 이동, 테이블 앉기, 복귀 애니메이션)
- 미팅 결과 → 채팅 게시 + 작업 이력 기록

### Phase 5: 에이전트 학습 & 모니터링

- 스킬 숙련도 시스템 (Beginner → Expert, 0-100)
- 학습 트리거 (작업 완료, 미팅, 피드백, 에러 복구)
- 캐릭터 시각적 업그레이드 (마일스톤 달성 시)
- 실시간 메트릭 (Throughput, Quality, Response Time, Error Rate)
- 모니터링 뷰 (Overview, Individual, Comparison, Alerts)

### Phase 6: 개발 오케스트레이터

- TODO 파서 → 의존성 해결이 포함된 작업 큐
- CLI 디스패처 (`claude -p` + API 키)
- 결과 검증 (테스트 러너)
- 기본 비용 추적

### Phase 7: 비용 & 최적화

- 일일 예산 적용 (런타임 + 개발)
- 에이전트별/모델별 비용 대시보드
- 월간 비용 리포트
- 작업 성공/실패 분석
- 모델 성능 비교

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
- 가용성: 24/7 (사용 제한 없음)
- 시각화: 모든 에이전트 활동이 2D 픽셀아트 오피스에 실시간 반영
- 품질: AGENT.md + 검증 게이트를 통한 일관된 품질
- 유연성: 모든 LLM의 강점을 에이전트 역할에 맞게 활용

