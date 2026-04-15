> **Navigation**: [Index](00-index.md) | **Overview** | [Runtime](02-runtime-orchestrator.md) | [Agents](03-agent-system.md) | [LLM](04-llm-backend.md) | [Database](05-database.md) | [API](06-api.md) | [Frontend](07-frontend-engine.md) | [Ops](08-operations.md) | [Impl](09-implementation.md)

# AI Agent Office - 아키텍처 개요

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

- **2D Office Engine**: `pixel-agents-main` 프로젝트 포크 (원본: VS Code 픽셀 에이전트 익스텐션)
  - Canvas 2D 렌더링, 캐릭터 스프라이트, 오피스 레이아웃, 캐릭터 이동/길찾기
  - 기존 기능 보존 및 확장

---

## 기술 스택

### 프론트엔드

- **프레임워크**: React `19.x`
- **상태관리**: Zustand `5.x`
- **빌드도구**: Vite `6.x`
- **스타일링**: Tailwind CSS `4.x`
- **2D 렌더링**: PixiJS `8.x`

### 백엔드

- **런타임**: Node.js `22 LTS` (Active LTS, ~2027-04 지원)
  > **EOL 참고**: Node.js 22 LTS는 2027-04 경 EOL 예정. EOL 6개월 전(2026-10경)부터 Node.js 24 LTS로의 마이그레이션 테스트를 시작하고, 주요 의존성(Fastify, PixiJS, BullMQ 등)의 호환성을 점검할 것. `engines` 필드를 `package.json`에 명시하여 버전 불일치를 사전 방지.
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
  > **버전 참고**: Drizzle ORM은 0.x 버전이므로 마이너 업데이트에서도 breaking changes가 발생할 수 있음. 업데이트 전 반드시 [Drizzle changelog](https://github.com/drizzle-team/drizzle-orm/releases)를 확인하고, 특히 스키마 정의 API, 마이그레이션 CLI 변경사항, `InferSelectModel`/`InferInsertModel` 호환성을 점검할 것.

### 테스트

- **유닛/통합**: Vitest `3.x`
- **E2E**: Playwright `1.59.x`

### 인프라

- **배포 환경**: DB+Redis+LiteLLM은 Docker, API 서버는 PM2 `6.x`, 프론트엔드는 Vite 빌드 → Fastify 정적 서빙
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
        script: "./scripts/orchestrator.js",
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
#### 프론트엔드 프로덕션 서빙

- **빌드**: `npm run build:client` → `packages/client/dist/` 에 정적 파일 생성 (Vite)
- **서빙**: Fastify 서버가 `@fastify/static` 플러그인으로 정적 파일 제공
  ```typescript
  // packages/server/src/app.ts (프로덕션 모드)
  if (process.env.NODE_ENV === 'production') {
    await app.register(import('@fastify/static'), {
      root: path.join(__dirname, '../../client/dist'),
      prefix: '/',
    });
    // SPA 폴백 — API 경로가 아닌 모든 GET 요청에 index.html 반환
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/') && !req.url.startsWith('/ws')) {
        return reply.sendFile('index.html');
      }
      reply.code(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
    });
  }
  ```
- **개발 모드**: Vite dev server (`npm run dev:client`, 포트 5173) + Fastify API 서버 (포트 3000) 별도 실행
- **별도 웹 서버 불필요** — Fastify가 API + 정적 파일 + WebSocket을 단일 포트에서 처리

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
- `working` 상태 에이전트는 서버 재시작 후 DB 상태 검증에서 복구 → [재해 복구 절차](08-operations.md#재해-복구-절차) 참조

- **CI/CD**: 없음
- **컨테이너**: Docker Compose (PostgreSQL + Redis + LiteLLM Proxy)
  - LiteLLM Proxy: `ghcr.io/berriai/litellm:main-v1.63.11` 이미지, 포트 4000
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
│   │   │   │   ├── teams/          # 팀 관리 UI
│   │   │   │   ├── meetings/       # 미팅 관리 UI
│   │   │   │   ├── settings/       # 설정 (LLM 키, 예산 등)
│   │   │   │   └── auth/           # 인증 (로그인 페이지)
│   │   │   ├── stores/             # Zustand 스토어
│   │   │   ├── hooks/              # 커스텀 React hooks
│   │   │   ├── lib/                # API 클라이언트, WebSocket, 유틸리티
│   │   │   └── types/              # 공유 타입 정의
│   │   ├── public/
│   │   │   └── assets/             # 스프라이트 PNG, 폰트
│   │   └── vite.config.ts
│   │
│   ├── server/                     # 백엔드 (Fastify)
│   │   ├── src/
│   │   │   ├── app.ts              # Fastify 앱 팩토리
│   │   │   ├── server.ts           # 서버 진입점
│   │   │   ├── routes/             # API 라우트 (도메인별)
│   │   │   │   ├── auth.ts
│   │   │   │   ├── chat.ts
│   │   │   │   ├── agents.ts
│   │   │   │   ├── projects.ts
│   │   │   │   ├── tasks.ts
│   │   │   │   ├── teams.ts
│   │   │   │   ├── meetings.ts
│   │   │   │   ├── llm.ts
│   │   │   │   ├── budget.ts
│   │   │   │   └── system.ts
│   │   │   ├── services/           # 비즈니스 로직
│   │   │   │   ├── orchestrator.ts  # 런타임 오케스트레이터 코어
│   │   │   │   ├── agent-matcher.ts # 에이전트 매칭 엔진
│   │   │   │   ├── llm-client.ts    # LiteLLM/OpenRouter 클라이언트
│   │   │   │   ├── queue.ts         # BullMQ 큐 관리
│   │   │   │   └── meeting.ts       # 미팅 진행 엔진
│   │   │   ├── db/                 # Drizzle ORM
│   │   │   │   ├── schema.ts       # Drizzle 스키마 정의 (source of truth)
│   │   │   │   ├── index.ts        # DB 연결
│   │   │   │   └── migrations/     # Drizzle Kit 마이그레이션 파일
│   │   │   ├── ws/                 # WebSocket 이벤트 핸들러
│   │   │   ├── plugins/            # Fastify 플러그인 (auth, cors 등)
│   │   │   ├── lib/                # 유틸리티, 상수, 헬퍼
│   │   │   └── types/              # 서버 타입 정의
│   │   └── tsconfig.json
│   │
│   └── shared/                     # 클라이언트/서버 공유 타입, 상수
│       └── src/
│           ├── types.ts            # Agent, Task, Project 등 공유 인터페이스
│           └── constants.ts        # 상태값, 이벤트명 등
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

**AST 파싱 전략 (TypeScript Compiler API)**:

```typescript
// scripts/codemap.ts — 핵심 로직
import ts from "typescript";

// 1. tsconfig.json 기반 프로그램 생성 (타입 정보 포함)
const program = ts.createProgram(["packages/server/src/**/*.ts"], compilerOptions);
const checker = program.getTypeChecker();

// 2. 각 소스 파일을 AST로 파싱하여 export 심볼 추출
for (const sourceFile of program.getSourceFiles()) {
  if (sourceFile.isDeclarationFile) continue; // .d.ts 제외

  const fileSymbol = checker.getSymbolAtLocation(sourceFile);
  const exports = checker.getExportsOfModule(fileSymbol);

  for (const exp of exports) {
    // 함수, 클래스, 타입, 상수 등 export된 심볼 이름과 종류 수집
    const kind = getSymbolKind(exp); // "function" | "class" | "type" | "const"
    fileMap[relativePath].exports.push({ name: exp.name, kind });
  }

  // 3. import 문 파싱 → 의존성 그래프 구축
  ts.forEachChild(sourceFile, (node) => {
    if (ts.isImportDeclaration(node)) {
      const moduleSpecifier = (node.moduleSpecifier as ts.StringLiteral).text;
      const resolvedPath = resolveModulePath(moduleSpecifier, sourceFile.fileName);
      fileMap[relativePath].imports.push(resolvedPath);
    }
  });
}
```

**순환 import 처리**:

```
순환 참조 감지: import 그래프 구축 시 DFS로 사이클 탐지
  → 사이클 발견 시:
    1. codemap.json의 해당 파일에 `circularDeps: ["src/a.ts → src/b.ts → src/a.ts"]` 기록
    2. 의존성 그래프에서 사이클 엣지를 약한 참조(weak edge)로 표시
    3. 관련 파일 선택 알고리즘에서 약한 참조는 포함하되 우선순위 최하위
    4. Pino 경고 로그: "Circular dependency detected: {cycle path}"
  → 빌드 차단하지 않음 (순환 참조가 TypeScript에서 유효한 경우 있음)
```

**증분 업데이트 전략**:

```
전체 재생성: 첫 실행 또는 tsconfig 변경 시
증분 업데이트: 파일 변경 감지 시 (해당 파일 + 역방향 의존성만 갱신)

변경 감지:
  codemap.json의 각 파일에 contentHash (SHA-256) 저장
  → 디스패치 전 변경된 파일만 재파싱
  → 변경 파일을 import하는 파일의 의존성도 재검증

파일별 contentHash 예:
  "src/routes/agents.ts": {
    "hash": "a1b2c3...",
    "imports": [...],
    "exports": [...],
    "tests": [...]
  }
```

> **해시 충돌 참고**: SHA-256 해시 충돌 확률은 프로젝트 규모(수백~수천 파일)에서 사실상 무시 가능한 수준이며, 단일 사용자 시스템에서 허용 가능한 위험으로 간주한다. 추가 안전장치가 필요한 경우, contentHash 비교 시 파일의 `mtime` (최종 수정 시각)을 보조 검증으로 함께 비교하여 해시가 동일하더라도 타임스탬프가 변경된 파일은 재파싱 대상에 포함하는 전략을 선택적으로 적용할 수 있다.

**테스트 파일 매칭 규칙**:

```
소스: src/services/agent.service.ts
테스트: tests/services/agent.service.test.ts  (경로 미러링 + .test.ts 접미사)

소스: src/routes/chat.ts
테스트: tests/routes/chat.test.ts
```

- 매칭 실패 시 (테스트 파일 없음): codemap에 `tests: []`로 기록 — 경고 없음

- **관련 파일 선택 알고리즘**:
  1. TODO에 명시된 파일 목록 (Files 메타데이터)
  2. \+ 해당 파일의 직접 import 의존성 (1-depth)
  3. \+ 관련 테스트 파일
  4. 토큰 예산(모델 컨텍스트의 20%) 초과 시 의존성부터 제거

- **모노레포**: 단일 레포에 `client` + `server` + `shared` 패키지
- **기능별 모듈**: `features/` 하위에 도메인별로 조직 (채팅, 대시보드, 오피스 등)
- **서비스 계층**: `routes/` → `services/` → `db/` 3단 분리

#### 주요 npm scripts (루트 package.json)

| 스크립트 | 명령 | 설명 |
|----------|------|------|
| `dev` | `concurrently "npm run dev:server" "npm run dev:client"` | 개발 모드 (서버+클라이언트 동시 실행) |
| `dev:server` | `tsx watch packages/server/src/server.ts` | Fastify 서버 핫 리로드 |
| `dev:client` | `vite --config packages/client/vite.config.ts` | Vite 개발 서버 (포트 5173) |
| `build` | `npm run build:shared && npm run build:server && npm run build:client` | 전체 빌드 |
| `build:shared` | `tsc -p packages/shared/tsconfig.json` | 공유 타입 빌드 |
| `build:server` | `tsc -p packages/server/tsconfig.json` | 서버 빌드 |
| `build:client` | `vite build --config packages/client/vite.config.ts` | 클라이언트 프로덕션 빌드 |
| `start` | `pm2 start ecosystem.config.cjs` | PM2로 프로덕션 서버 시작 |
| `test` | `vitest run` | 전체 테스트 실행 |
| `test:watch` | `vitest` | 테스트 감시 모드 |
| `db:migrate` | `drizzle-kit migrate` | DB 마이그레이션 적용 |
| `db:generate` | `drizzle-kit generate` | 마이그레이션 파일 생성 |
| `db:seed` | `tsx packages/server/src/db/seed.ts` | 시드 데이터 삽입 |
| `codemap` | `tsx scripts/codemap.ts` | Codemap 생성/갱신 |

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
         │  export type AgentStatus = "idle" | "working" | "meeting" | "learning" | "offline"  // 리터럴 유니온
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

→ [런타임 오케스트레이터 상세](02-runtime-orchestrator.md) | [에이전트 시스템](03-agent-system.md) | [LLM 백엔드](04-llm-backend.md) | [데이터베이스](05-database.md)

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
