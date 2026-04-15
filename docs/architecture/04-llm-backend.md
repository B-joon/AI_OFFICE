> **Navigation**: [Index](00-index.md) | [Overview](01-overview.md) | [Runtime](02-runtime-orchestrator.md) | [Agents](03-agent-system.md) | **LLM** | [Database](05-database.md) | [API](06-api.md) | [Frontend](07-frontend-engine.md) | [Ops](08-operations.md) | [Impl](09-implementation.md)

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

→ [런타임에서 LLM 호출 흐름](02-runtime-orchestrator.md#런타임-흐름)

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

  - **Ollama 동시 요청 초과 시 오버플로 전략**:
    - Ollama는 로컬 GPU/CPU 자원 제약으로 동시 1개 요청만 허용
    - 초과 요청 발생 시: **큐 대기 + 타임아웃** 방식 적용
      1. BullMQ에서 Ollama 전용 Worker를 `concurrency=1`로 설정 → 자연스러운 직렬 처리
      2. 큐 대기 시간이 **30초**를 초과하면 타임아웃 → 해당 작업을 LiteLLM 경유 Haiku로 폴백
      3. 폴백 발생 시 `llm_call_logs`에 `fallback_reason: "ollama_queue_timeout"` 기록
    - 유료 모델 폴백이 불가한 경우 (예산 소진): 사용자에게 알림 후 작업 보류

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

  → [정규 스키마 정의는 02-runtime-orchestrator.md 참조](02-runtime-orchestrator.md#연동-메커니즘-상세)

  요약:
  - `DevTaskPayload`: taskId, projectId, type, todo(DevTodoItem[]), context(relatedFiles, requirements, previousAttempt), priority, callbackQueue
  - `DevResultPayload`: taskId, status(completed/failed/partial), results[](todoId별 검증 결과 — build/lint/test), tokenUsage

  **DevTodoItem / DevResultPayload TypeScript 인터페이스 정의**:

  > **Source of Truth**: 02-runtime-orchestrator.md — 아래는 04 관점에서의 참조용 정의

  ```typescript
  // 정규 스키마는 02-runtime-orchestrator.md 참조
  interface DevTodoItem {
    id: string;                        // TODO 항목 고유 ID
    title: string;                     // 작업 제목 (예: "POST /api/agents 구현")
    description: string;               // 자기완결형 작업 명세 (SQL, API 형식 등 포함)
    complexity: "simple" | "complex";  // 복잡도 → 타임아웃/모델 선택에 사용
    dependsOn: string[];               // 선행 DevTodoItem.id 목록
    files: string[];                   // 관련 파일 경로 목록
    changes: string[];                 // 세부 변경 항목 체크리스트
    verification: string;              // 검증 방법 (테스트 명령어 등)
  }

  // 정규 스키마는 02-runtime-orchestrator.md 참조 — 아래는 동일 정의의 상세 버전
  // 개발 결과 페이로드 스키마
  interface DevResultPayload {
    taskId: string;                    // DevTaskPayload.taskId와 매칭
    status: "completed" | "failed" | "partial";  // partial = 일부 TODO만 완료
    results: DevTodoResult[];          // TODO 항목별 개별 결과
    tokenUsage: {
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      totalCost: number;               // USD 기준 비용
    };
    logs: string;                      // stdout/stderr 수집 내용
    duration: number;                  // 실행 시간 (ms)
  }

  interface DevTodoResult {
    todoId: string;
    status: "pass" | "fail" | "skip";
    summary: string;                   // 변경사항 요약
    filesChanged: string[];            // 변경된 파일 목록
    buildResult: { success: boolean; errors?: string[] };
    lintResult: { success: boolean; warnings?: string[] };
    testResult: { success: boolean; passed: number; failed: number; skipped: number };
    error?: string;                    // 실패 시 에러 메시지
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

  **우선순위 큐 처리 메커니즘**:

  BullMQ는 내부적으로 Redis의 Sorted Set(ZSET)을 사용하여 우선순위를 구현.
  우선순위 값이 score로 저장되며 `ZPOPMIN`으로 가장 낮은 score(= 최고 우선순위)부터 꺼냄.

  ```
  # Redis 내부 구조 (BullMQ가 자동 관리)
  ZADD bull:llm-tasks:prioritized <priority> <jobId>

  # 예: 사용자 직접 요청 (priority=1)
  ZADD bull:llm-tasks:prioritized 1 "job:chat-msg-001"

  # 예: 백그라운드 학습 (priority=4)
  ZADD bull:llm-tasks:prioritized 4 "job:learning-002"

  # Worker가 다음 작업을 가져올 때
  ZPOPMIN bull:llm-tasks:prioritized  → priority=1 작업 먼저 반환
  ```

  **프리엠션 (순위 4 일시 중단) 구현**:

  ```typescript
  // services/queue.ts — 순위 1 진입 시 순위 4 프리엠션

  // 1. 순위 1 작업 진입 시 순위 4 active job을 pause 처리
  llmQueue.on("added", async (job) => {
    if (job.opts.priority === 1) {
      const activeJobs = await llmQueue.getActive();
      for (const active of activeJobs) {
        if (active.opts.priority === 4) {
          // pause 대상 jobId를 Redis SET에 저장
          await redis.sadd("preempted:llm-tasks", active.id);
          await active.moveToDelayed(Date.now() + 300000); // 5분 후 자동 재개 (안전장치)
        }
      }
    }
  });

  // 2. 순위 1 작업 완료 시 pause된 순위 4 job을 즉시 복귀
  llmQueue.on("completed", async (job) => {
    if (job.opts.priority === 1) {
      const preemptedIds = await redis.smembers("preempted:llm-tasks");
      for (const jobId of preemptedIds) {
        const preemptedJob = await llmQueue.getJob(jobId);
        if (preemptedJob) {
          await preemptedJob.moveToDelayed(Date.now()); // 즉시 재개
        }
      }
      await redis.del("preempted:llm-tasks");
    }
  });
  ```

  - BullMQ `priority` 옵션: `Queue.add(name, data, { priority: 1~4 })` — 숫자가 낮을수록 우선
  - 프리엠션은 순위 1 ↔ 순위 4 간에만 적용 (순위 2, 3은 자연 순서 대기)
  - 순위 1 진입 시 순위 4 active job의 jobId를 Redis SET에 저장하고 `moveToDelayed`로 일시 중단
  - 순위 1 완료 후 저장된 jobId를 `moveToDelayed(Date.now())`로 즉시 재개
  - 5분 타임아웃은 안전장치 — 순위 1 완료 이벤트 누락 시에도 자동 복귀 보장

### Rate Limiting 대응

- **프로바이더별 RPM/TPM 제한 관리 방법**: 슬라이딩 윈도우

  | 프로바이더 | RPM 기본 한도 | TPM 기본 한도 | 적용 비율 |
  |-----------|-------------|-------------|----------|
  | Anthropic | 플랜별 상이 (50~1000) | 플랜별 상이 | 한도의 80% |
  | OpenAI | 티어별 상이 (60~10000) | 티어별 상이 | 한도의 80% |
  | Google | 프로젝트별 상이 | 프로젝트별 상이 | 한도의 80% |
  | Ollama | 제한 없음 (로컬) | 제한 없음 | GPU 1요청 제한 |

  - 실제 한도의 **80%를 내부 상한**으로 설정 → 버스트 여유 확보
    - **80% 선정 근거**: LLM API 요청은 버스트 패턴이 빈번함 (예: 미팅 발언 생성 시 다수 에이전트 동시 호출). 80%로 20% 여유를 확보하면 순간 버스트가 실제 한도를 초과하지 않으면서도 처리량을 최대화할 수 있음. 너무 낮으면 (예: 60%) 유휴 용량 낭비, 너무 높으면 (예: 95%) 429 에러 빈발.
    - **프로바이더별 비율 권장값**:
      | 프로바이더 | 권장 비율 | 이유 |
      |-----------|----------|------|
      | Anthropic | 80% (기본값) | 안정적인 rate limit 응답, 표준 적용 |
      | OpenAI | 75% | 티어별 한도 변동이 크고, TPM 제한이 엄격한 경향 |
      | Google | 85% | 상대적으로 관대한 rate limit 정책 |
      | Ollama | N/A | 로컬 실행으로 rate limit 미적용 (GPU 동시 요청 1개 제한만) |
    - 설정 화면에서 사용자가 프로바이더별 내부 비율을 직접 조정 가능 (기본값 제공)
  - 사용자가 설정 화면에서 프로바이더별 실제 RPM/TPM 한도 입력 (BYOK이므로 플랜마다 다름)
  - 슬라이딩 윈도우로 1분 단위 요청 수/토큰 수 추적 (Redis ZSET 활용)

  **슬라이딩 윈도우 알고리즘 (Redis ZSET)**:

  ```
  # 키 구조: rate:{provider}:{metric}  (metric = rpm 또는 tpm)
  # score = 타임스탬프(ms), member = 고유 요청 ID

  # 1. 요청 발생 시 기록
  ZADD rate:anthropic:rpm <now_ms> "req-uuid-001"

  # TPM의 경우 토큰 수만큼 멤버를 추가하는 대신, member에 토큰 수를 인코딩
  ZADD rate:anthropic:tpm <now_ms> "req-uuid-001:tokens=1500"

  # 2. 윈도우 밖(1분 이전) 데이터 제거
  ZREMRANGEBYSCORE rate:anthropic:rpm 0 <now_ms - 60000>

  # 3. 현재 윈도우 내 요청 수 조회
  ZCARD rate:anthropic:rpm  → 현재 1분간 요청 수

  # 4. TPM 계산 (멤버에서 토큰 수 파싱하여 합산)
  ZRANGEBYSCORE rate:anthropic:tpm <now_ms - 60000> +inf
  → 각 멤버의 tokens 값을 합산하여 현재 TPM 산출
  ```

  ```typescript
  // services/rate-limiter.ts — 슬라이딩 윈도우 체크
  async function checkRateLimit(
    provider: string,
    estimatedTokens: number
  ): Promise<{ allowed: boolean; retryAfterMs?: number }> {
    const now = Date.now();
    const windowMs = 60_000;
    const rpmKey = `rate:${provider}:rpm`;
    const tpmKey = `rate:${provider}:tpm`;

    // 윈도우 밖 데이터 정리 + 현재 카운트 조회 (파이프라인으로 원자적 실행)
    const pipeline = redis.pipeline();
    pipeline.zremrangebyscore(rpmKey, 0, now - windowMs);
    pipeline.zcard(rpmKey);
    pipeline.zremrangebyscore(tpmKey, 0, now - windowMs);
    pipeline.zrangebyscore(tpmKey, now - windowMs, "+inf");
    const results = await pipeline.exec();

    const currentRpm = results[1][1] as number;
    const tpmMembers = results[3][1] as string[];
    const currentTpm = tpmMembers.reduce(
      (sum, m) => sum + parseInt(m.split(":tokens=")[1] ?? "0"),
      0
    );

    const limits = await getProviderLimits(provider); // DB에서 사용자 설정 조회
    const rpmThreshold = limits.rpm * 0.8; // 80% 내부 상한
    const tpmThreshold = limits.tpm * 0.8;

    if (currentRpm >= rpmThreshold || currentTpm + estimatedTokens > tpmThreshold) {
      // 가장 오래된 요청이 윈도우를 벗어나는 시점 계산
      const oldest = await redis.zrange(rpmKey, 0, 0, "WITHSCORES");
      const retryAfterMs = oldest.length ? (parseInt(oldest[1]) + windowMs) - now : 1000;
      return { allowed: false, retryAfterMs };
    }

    return { allowed: true };
  }
  ```

  - 모든 연산은 Redis 파이프라인으로 원자적 실행 (네트워크 왕복 1회)
  - TTL: 각 ZSET 키에 `EXPIRE 120` 설정 (2분) — 비활성 프로바이더 키 자동 정리
  - Ollama(로컬)는 rate limit 체크 없이 GPU 동시 요청 1개 제한만 적용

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

  **예상 토큰 사전 추정 방식**:
  - 입력 토큰: `tiktoken` 근사치 (cl100k_base 인코딩, Anthropic/OpenAI 모두 지원)
  - 출력 토큰: 모델별 `max_tokens` 설정값의 50%를 예상치로 사용 (보수적 추정)
  - 예상 비용: `model_pricing` 테이블에서 단가 조회 → (입력 × 입력단가 + 예상출력 × 출력단가) / 1,000,000
  - 실제 비용과의 차액은 LLM 호출 완료 후 Redis에서 원자적 보정 (환급 또는 추가 차감)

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

### Claude Code CLI 연동 상세

#### CLI 디스패치 방법

```typescript
// scripts/orchestrator.ts — CLI 프로세스 생성
import { spawn } from "child_process";

interface CliDispatchOptions {
  todoItem: DevTodoItem;
  relatedFiles: string[];        // codemap 기반 관련 파일
  requirements: string;          // 자기완결형 작업 명세
  modelHint?: string;            // 복잡도 기반 모델 힌트
  previousAttempt?: { error: string; approach: string };
}

function dispatchToCli(options: CliDispatchOptions): ChildProcess {
  const prompt = buildPrompt(options);  // 아래 프롬프트 구성 참조

  const child = spawn("claude", [
    "-p", prompt,                // --print 모드 (비대화형, 결과만 출력)
    "--model", options.modelHint ?? "sonnet",
    "--output-format", "json",   // 구조화된 출력
    "--max-turns", "20",         // 최대 에이전트 루프 횟수
  ], {
    cwd: process.cwd(),          // 프로젝트 루트
    env: { ...process.env },     // ANTHROPIC_API_KEY 등 상속
    timeout: 600_000,            // 10분 타임아웃
  });

  return child;
}
```

- `claude -p`: 비대화형 모드 — 프롬프트를 입력받아 작업 수행 후 결과 출력, 사용자 입력 대기 없음
- `--max-turns`: CLI 에이전트 루프 반복 횟수 제한 (무한 루프 방지)
- **max-turns 도달 시 처리**:
  - CLI가 `--max-turns 20`에 도달하면 현재 턴 완료 후 프로세스가 정상 종료됨 (exit code 0)
  - 오케스트레이터는 CLI 출력의 JSON에서 `"stop_reason"` 필드를 확인:
    - `"stop_reason": "max_turns"` → 작업이 완료되지 않았을 가능성이 있음
    - 이 경우 검증 게이트(test/lint/typecheck)를 실행하여 현재 상태 평가
    - **검증 통과** → `status: "completed"`로 처리 (작업이 실질적으로 완료된 것으로 간주)
    - **검증 실패** → `status: "partial"`로 기록, `previousAttempt`에 진행 상황 포함하여 재시도 (최대 2회)
  - 부분 완료(partial)는 허용됨: 완료된 변경사항은 유지하고, 미완료 부분만 재시도 대상
  - 2회 재시도 후에도 partial이면 사용자에게 알림하고 수동 개입 요청
- 프로세스당 1개 작업 — 동시 실행은 BullMQ Worker concurrency로 제어

#### AGENT.md 설정

프로젝트 루트에 위치하는 Claude Code CLI 에이전트 설정 파일:

```markdown
# AGENT.md (프로젝트 루트)

## Role
AI Agent Office 프로젝트의 자동화된 개발 작업을 수행하는 에이전트.

## Rules
- 기존 코드 컨벤션을 따르세요 (Fastify + Drizzle ORM + Zod + Zustand)
- 타입 안전성을 최우선으로 합니다 (strict TypeScript)
- 파일 수정 전 반드시 기존 코드를 읽으세요
- 테스트 파일이 있으면 테스트도 함께 업데이트하세요
- 하드코딩된 비밀값을 절대 포함하지 마세요

## Project Structure
- packages/server/    — Fastify 백엔드
- packages/client/    — React + PixiJS 프론트엔드
- packages/shared/    — 공유 타입, 상수
```

#### CLI Hooks 설정

PostToolUse 훅으로 코드 생성 후 자동 검증:

```json
// .claude/settings.json (프로젝트 내)
{
  "hooks": {
    "PostToolUse": [
      {
        "tool": "Write",
        "command": "npm run lint:fix -- --quiet ${file}"
      }
    ],
    "Stop": [
      {
        "command": "npm run typecheck && npm run test -- --run --reporter=json"
      }
    ]
  }
}
```

- `PostToolUse.Write`: 파일 작성 후 자동 린트/포맷
- `Stop`: CLI 세션 종료 시 타입체크 + 테스트 실행 → 결과를 검증 게이트에 전달

#### 프로세스 관리

| 항목 | 설정 | 비고 |
|------|------|------|
| 동시 실행 | BullMQ Worker concurrency=1 | CLI 프로세스 간 파일 충돌 방지 |
| 타임아웃 | 10분 (simple), 30분 (complex) | `DevTodoItem.complexity` 기반 |
| 재시도 | 최대 2회 (이전 에러를 프롬프트에 포함) | `previousAttempt` 컨텍스트 주입 |
| 프로세스 종료 | SIGTERM → 10초 대기 → SIGKILL | Graceful shutdown |
| 로그 수집 | stdout/stderr를 버퍼에 수집 → `DevResultPayload`에 포함 | 디버깅용 |
| PM2 관리 | `ai-office-dev-orch` 프로세스 (ecosystem.config.cjs) | 서버와 독립 |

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

> **통화 단위**: 이 문서의 모든 비용은 **USD (미국 달러)** 기준입니다.

→ [에이전트별 모델 매핑](03-agent-system.md)

**런타임 + 개발 합산: 작업의 80%는 Haiku/Ollama로 충분** → 평균 비용 대폭 감소.

> **참고**: 위 토큰 단가는 **2026년 3월 기준**이며, 프로바이더별 가격 변동에 따라 실제 비용이 달라질 수 있습니다. 최신 가격은 각 프로바이더의 pricing 페이지를 확인하세요.
> - **가격 업데이트 메커니즘**: `model_pricing` DB 테이블에 모델별 단가를 관리하며, 분기별로 프로바이더 pricing 페이지와 비교하여 업데이트합니다. 비용 계산 모듈이 이 테이블을 참조하므로 단가 변경 시 설정 페이지(`PATCH /api/llm/pricing/:model`) 또는 시드 스크립트로 수정하면 서버 재시작 없이 전체 시스템에 반영됩니다. → [model_pricing 테이블](05-database.md#model_pricing-테이블)

### 내장 비용 제어

```
1. 일일 예산 상한        — $15/일 도달 시 알림/중단 (기본: 런타임+개발 합산, 선택: 분리 관리)
2. 작업별 비용 추적      — 토큰 사용량 기록
3. 프롬프트 캐싱         — 반복 컨텍스트 90% 할인
4. 자동 모델 라우팅      — 에이전트 역할/작업 복잡도 → 최적 모델
                           모델 결정 우선순위: ① agents.llm_model (수동 지정값, NULL이 아니면 무조건 사용)
                                              ② 역할 기반 자동 선택 (위 에이전트별 모델 매핑 테이블 참조)
                                              ③ 작업 복잡도 보정 (complex 작업은 한 단계 상위 모델 자동 승격)
5. 유휴 시간 차단        — 에이전트 idle 상태에서 LLM 호출 방지
6. 월간 리포트           — 모델/에이전트/작업 유형별 비용 분석
```

→ [budget_settings/llm_calls 테이블](05-database.md#budget_settings-테이블)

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
  - 예상 재생성 시간:
    - 단일 파일 증분 업데이트: ~50-200ms (AST 파싱 + JSON 패치)
    - 전체 재생성 (프로젝트 규모 ~500 파일): ~5-15초
    - 전체 재생성 (대규모 ~2000 파일): ~30-60초
  - 대량 리팩토링 시 배치 처리:
    - 다수 파일이 동시에 변경되는 경우 (예: 대규모 리팩토링, 브랜치 전환) 파일별 개별 갱신 대신 **배치 모드** 적용
    - 변경 파일 목록을 수집 후 일괄 AST 파싱 → 단일 codemap.json 쓰기로 I/O 최소화
    - **디바운스**: 연속 변경 감지 시 500ms 대기 후 배치 실행 (파일 감시 이벤트 폭주 방지)
    - 배치 처리 중 신규 디스패치 요청이 있으면 기존 codemap으로 진행 (배치 완료 대기하지 않음)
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

캐시 무효화 트리거:
  - AGENT.md 해시 변경         → AGENT.md 파일의 SHA-256 해시를 캐시 키에 포함,
                                  파일 수정 시 해시 불일치로 자동 무효화
  - Codemap 업데이트            → codemap.json 갱신 시 codemap 관련 캐시 키 무효화
  - 시스템 프롬프트 수정          → 에이전트 역할 정의/프로젝트 컨벤션 변경 시 해당 캐시 무효화
  - SKILL.md 변경              → 스킬 파일 해시 변경 감지 시 무효화
  - 무효화 방식: 캐싱 가능 블록의 해시를 cache_control 마커와 함께 전송,
                Anthropic API의 ephemeral 캐시 (5분 TTL)가 자동 관리
  - 수동 무효화: 관리 API `POST /api/system/cache/invalidate` 제공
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

→ [런타임 오케스트레이터](02-runtime-orchestrator.md) | [에이전트 시스템](03-agent-system.md) | [DB 스키마](05-database.md)

---
