> **Navigation**: [Index](00-index.md) | [Overview](01-overview.md) | [Runtime](02-runtime-orchestrator.md) | [Agents](03-agent-system.md) | [LLM](04-llm-backend.md) | [Database](05-database.md) | **API** | [Frontend](07-frontend-engine.md) | [Ops](08-operations.md) | [Impl](09-implementation.md)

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
BACKUP_DIR=./backups                  # 백업 파일 저장 경로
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
- **응답**: 제한 초과 시 `429 Too Many Requests` + `Retry-After` 헤더 (값은 **초 단위 정수**, 예: `Retry-After: 60` = 60초 후 재시도, RFC 7231 Section 7.1.3 준수)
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

→ [프로젝트 디렉토리 구조](01-overview.md#프로젝트-디렉토리-구조)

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
    - Redis 키 패턴: `ws:seq` (글로벌 단일 시퀀스 — 모든 이벤트 타입에 공통 사용)
    - 단일 시퀀스를 사용하는 이유: 클라이언트가 이벤트 타입에 관계없이 단일 lastSeq로 갭을 감지하여 구현이 단순
    - Redis 유실 시: full_refresh 발행 (seq 복구 불가 → 클라이언트에 `system:full_refresh` 이벤트)
    - 클라이언트: 마지막 수신한 `seq`를 로컬 저장 → 재연결 시 `ws://host/ws?token=<JWT>&lastSeq=<N>`으로 전달
    - 서버: `lastSeq` 이후 이벤트를 Redis 리스트에서 조회하여 일괄 전달 (최대 1,000건, 초과 시 full refresh 안내)
    - 이벤트 버퍼: Redis LIST `ws:event_buffer`에 최근 1시간분 이벤트를 JSON 직렬화하여 RPUSH 보관
      - 키 구조: `ws:event_buffer` (단일 리스트)
      - 각 항목: `JSON.stringify(wsEvent)` (seq 포함)
      - 정리: BullMQ repeat job (매 10분)으로 1시간 초과 항목 LTRIM
      - 재연결 복구: `lastSeq` 기준으로 리스트를 순회하여 누락 이벤트 필터링 후 일괄 전달
      - 검색 성능: LRANGE로 전체 리스트 조회 후 서버에서 seq 필터링 (단일 리스트 최대 10,000건이므로 O(N) 스캔 허용)
      - 최적화: 이벤트가 seq 순으로 RPUSH되므로, 이진 탐색으로 시작 위치를 찾을 수 있으나 10,000건 규모에서는 순차 스캔으로 충분
      - 대량 재연결 동시 발생 시: 각 클라이언트별 LRANGE 호출이 Redis 부하를 줄 수 있으므로, 결과를 서버 메모리에 단기 캐싱 (TTL 5초)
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
         metadata?: {                // 선택 — Zod 검증: z.object({...}).partial().optional()
           mentionedAgentIds?: string[],  // z.array(z.string().uuid()) — @멘션 에이전트 목록
           fileRefs?: string[],           // z.array(z.string().uuid()) — [file:UUID] 참조 목록
           routedFrom?: string,           // z.string().uuid() — Secretary가 라우팅한 원본 에이전트 ID
           taskId?: string,               // z.string().uuid() — 연관 작업 ID (작업 컨텍스트 내 대화)
           meetingId?: string             // z.string().uuid() — 연관 미팅 ID (미팅 결과 공유 등)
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
       - **커서 안정성과 WebSocket 이벤트**:
         cursor는 메시지 UUID (PK)를 사용하므로 실시간 WebSocket으로 새 메시지가 삽입되어도
         기존 커서의 안정성이 보장됩니다. UUID + created_at 복합 정렬 기준 사용.
         WebSocket의 seq 번호는 이벤트 갭 복구 전용이며 페이지네이션에는 사용하지 않습니다.
         타임스탬프 대신 UUID 커서를 사용하는 이유: 동일 밀리초에 여러 메시지 생성 가능 (에이전트 동시 응답)
GET    /api/chat/:projectId/messages/:agentId — 특정 에이전트와의 Direct Chat 이력 (동일 페이지네이션)
DELETE /api/chat/:projectId        — 프로젝트 채팅 이력 전체 하드 딜리트 (프로젝트 자체는 유지)
       Query: ?confirm=true (필수) — 실수 방지, confirm 미전달 시 400 반환
       → 개별 메시지 삭제(아래)는 소프트 딜리트, 전체 삭제는 하드 딜리트 (복구 불가)
GET    /api/chat/:projectId/search — 프로젝트 내 메시지 검색
       Query: ?q=키워드&limit=20 — PostgreSQL ILIKE 검색, 결과에 전후 메시지 1개씩 포함
DELETE /api/chat/messages/:id      — 사용자 메시지 삭제 (sender_type='user'만 허용, content를 "[삭제된 메시지]"로 대체)
```

→ [런타임 채팅 시스템](02-runtime-orchestrator.md#채팅-시스템)

#### 프로젝트

```
POST   /api/projects               — 프로젝트 생성
GET    /api/projects               — 프로젝트 목록 (status 필터)
GET    /api/projects/:id           — 프로젝트 상세 (팀, 작업 요약 포함)
PATCH  /api/projects/:id           — 프로젝트 수정 (이름, 설명, 상태, 파이프라인, 복구)
       Body: { status?, pipelineStepStatus?, feedback?, restore?, manualStepVerification?: { stepIndex: number, verified: boolean, note?: string } }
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
         5. **바이러스/멀웨어 스캔**: 단일 사용자 시스템으로 신뢰된 사용자만 접근하므로
            별도의 격리(quarantine) 절차 없이 업로드 즉시 저장합니다.
            보안 강화가 필요한 경우 ClamAV 연동을 고려할 수 있으나, Phase 1에서는 미적용.
            MIME 화이트리스트 + Magic byte 검증 + 실행 파일 차단이 1차 방어선으로 충분합니다.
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
PATCH  /api/agents/:id             — 에이전트 설정 변경
       Body: z.object({ name?: string, personality?: PersonalityConfig, llm_model?: string|null, status?: 'idle'|'offline', character_config?: CharacterConfig })
       Status 전환 제한: 사용자가 API로 변경 가능한 상태는 idle ↔ offline만 허용
       working/meeting/learning은 시스템 전환 전용 → 수동 변경 시 VALIDATION_ERROR 반환
DELETE /api/agents/:id             — 에이전트 삭제
GET    /api/agents/:id/stats       — 에이전트 스킬 통계 조회
       응답: AgentStats — { taskThroughput, qualityScore, avgResponseTime, errorRate, collaborationScore, skillGrowthRate, totalTasksCompleted, activeSince }
GET    /api/agents/:id/history     — 에이전트 작업 이력 조회
       응답: { history: TaskEvent[], pagination: { total, page, limit } }
```

→ [에이전트 CRUD](03-agent-system.md)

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
       응답: { events: TaskEvent[], pagination: { total, page, limit } }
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
       Zod 검증 스키마:
         rpmLimit:       z.number().int().min(1).max(100_000).nullable()  // 분당 요청 수 (NULL=무제한)
         tpmLimit:       z.number().int().min(100).max(10_000_000).nullable()  // 분당 토큰 수 (NULL=무제한)
         internalRatio:  z.number().int().min(1).max(100)  // 내부 적용 비율 (%)
         maxConcurrent:  z.number().int().min(1).max(20)   // 최대 동시 요청 수
         isEnabled:      z.boolean()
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
GET    /api/system/bootstrap        — 앱 초기 로드용 배치 API
       응답: { agents[], projects[], teams[], activeProject, activeMeetings[],
               budget{}, providers[], queue{}, officeLayout{} }
       → [상세 응답 스키마](02-runtime-orchestrator.md#초기-로드-api-get-apisystembootstrap)
       **응답 압축**: bootstrap 응답은 다수의 엔티티를 포함하여 크기가 클 수 있으므로
       `@fastify/compress` 플러그인으로 gzip 압축 적용 (Content-Encoding: gzip).
       클라이언트 Accept-Encoding: gzip 헤더 포함 시 자동 활성화.
       압축 최소 임계값: 1KB 이상 응답에만 적용 (소규모 응답은 압축 오버헤드 방지).
       bootstrap 외 다른 API 응답에도 동일하게 적용됩니다.
GET    /api/system/queue            — BullMQ 큐 상태 (대기/처리중/완료/DLQ 수)
       응답: { waiting, active, completed, failed, deadLetter }
       # 프로바이더 상태는 GET /api/llm/providers로 통합 — 중복 엔드포인트 방지
GET    /api/system/queue/dlq       — DLQ 작업 목록 (상세 포함)
POST   /api/system/queue/dlq/:jobId/retry  — DLQ 작업 수동 재시도
       재시도 정책:
         - DLQ 진입 전 자동 재시도: 최대 3회, 지수 백오프 (5초 → 15초 → 45초, backoffType: 'exponential', delay: 5000)
         - DLQ 수동 재시도: 횟수 제한 없음 (사용자 판단), 단 동일 jobId로 연속 재시도 시 최소 10초 간격 강제
         - 수동 재시도 시 error_count를 0으로 리셋하고 priority를 원래 값으로 복원
         - 재시도 실패 시 다시 DLQ로 진입 (자동 재시도 3회 적용)
DELETE /api/system/queue/dlq/:jobId        — DLQ 작업 삭제
PATCH  /api/system/office-layout          — 오피스 레이아웃 수정 (Phase 2+)
       Body: { desks: [...], meetingRooms: [...] }
POST   /api/system/cache/invalidate       — 캐시 수동 무효화
       Body: { targets: ["routing_cache", "codemap", ...] }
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
chat:message_deleted    — 사용자 메시지 삭제 (DELETE /api/chat/messages/:id 후 다중 탭 동기화)
chat:agent_typing       — 에이전트 응답 생성 중

# 미팅
meeting:scheduled       — 미팅 예약됨
meeting:started         — 미팅 시작
meeting:utterance       — 미팅 중 에이전트 발언 (실시간 transcript)
meeting:ended           — 미팅 종료 (요약 포함)
meeting:cancelled       — 미팅 취소
meeting:waiting         — 모든 회의실 사용 중으로 미팅 대기열 등록됨 (사용자에게 "회의실 대기 중" 안내)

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
system:layout_migration_failed — 오피스 레이아웃 마이그레이션 실패 (버전 불일치 감지 시)
system:bootstrap_oversized — Bootstrap API 응답이 1MB 초과 시 경고 (경량화 모드 활성화 안내)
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
// 공통 래퍼 — 모든 WebSocket 이벤트는 이 인터페이스로 래핑하여 전송
interface WsEvent<T = unknown> {
  event: string;          // 이벤트명 (예: "agent:status_changed"), 네임스페이스:액션 형식
  seq: number;            // 단조 증가 시퀀스 번호 (Redis INCR) — 이벤트 갭 복구에 사용
                          // 서버 재시작 시에도 Redis에서 이전 값 이어서 증가 (메모리 카운터 미사용)
                          // 클라이언트는 마지막 수신한 seq를 로컬 저장 → 재연결 시 lastSeq 파라미터로 전달
  data: T;                // 이벤트별 페이로드 (아래 각 이벤트 타입 참조)
  timestamp: string;      // ISO8601 형식 (예: "2026-01-15T09:30:00.000Z"), 서버 시각 기준
}

// 서버 → 클라이언트 전송 시 JSON 직렬화: JSON.stringify(wsEvent)
// 클라이언트 수신 시: const event: WsEvent = JSON.parse(message.data)
// seq 갭 감지: 수신한 seq가 마지막 seq + 1이 아니면 누락 이벤트 존재 → 재연결 또는 full_refresh 요청

// === 주요 이벤트 페이로드 TypeScript 인터페이스 ===

type AgentStatus = 'idle' | 'working' | 'meeting' | 'learning' | 'offline';
type SkillLevel = 'beginner' | 'intermediate' | 'advanced' | 'expert';
type SenderType = 'user' | 'agent' | 'system';
type Channel = 'general' | 'direct';

interface AgentCreatedPayload {
  agent: { id: string; name: string; role: string; status: AgentStatus };
}

interface AgentDeletedPayload {
  agentId: string; name: string; reassignedTasks: number;
}

interface AgentStatusChangedPayload {
  agentId: string; prev: AgentStatus; next: AgentStatus; taskId?: string;
}

interface AgentLevelUpPayload {
  agentId: string; skillType: string; prevLevel: SkillLevel; newLevel: SkillLevel;
}

interface AgentUpdatedPayload {
  agentId: string;
  changes: Partial<Agent>;  // 변경된 필드만 포함
  updatedAt: string;
}

interface TaskCreatedPayload {
  task: { id: string; projectId: string; title: string; parentTaskId?: string; createdBy: 'user' | 'agent' };
}

interface TaskCompletedPayload {
  taskId: string; agentId: string; result: Record<string, unknown>;
}

interface TaskFailedPayload {
  taskId: string; agentId: string; errorCount: number; lastError: string;
}

interface ChatNewMessagePayload {
  message: { id: string; projectId: string; agentId?: string; senderType: SenderType; channel: Channel; targetAgentId?: string; content: string; metadata?: Record<string, unknown> };
}

interface MeetingEndedPayload {
  meetingId: string; summary: string; decisions: string[]; actionItems: Array<{ assignee: string; task: string; deadline?: string }>;
}

interface BudgetWarningPayload {
  currentUsage: number; dailyLimit: number; percentage: number;
}

interface SystemFullRefreshPayload {
  reason: 'seq_gap_exceeded' | 'offline_too_long'; lastSeq: number;
}

// 사용 예: WsEvent<AgentStatusChangedPayload>, WsEvent<ChatNewMessagePayload> 등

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
// REST 응답 (POST /api/tasks/:id/delegate):
// { success: true, data: { taskId, fromAgent: { id, name }, toAgent: { id, name }, status: "assigned" } }
// 이벤트 발행 순서: ① task:delegated → ② agent:status_changed (fromAgent → idle) → ③ task:assigned (toAgent)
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
// chat:message_deleted
{ messageId: string; projectId: string }  // 삭제된 메시지 ID (다중 탭 동기화용)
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
// meeting:waiting
{ meetingId: string; queuePosition: number; estimatedWaitMs?: number }  // 대기열 위치 + 예상 대기 시간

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
{ detectedAt: string; provider?: string; service: "postgresql" | "redis" | "llm_provider"; details?: string }
// system:full_refresh
{ reason: "seq_gap_exceeded" | "offline_too_long"; lastSeq: number }
// system:layout_migration_failed
{ currentVersion: number; expectedVersion: number; error: string }
// system:bootstrap_oversized
{ sizeBytes: number; thresholdBytes: number; lightweightMode: boolean }  // 경량화 모드 활성화 여부
```

→ [DB 스키마](05-database.md)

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

모든 API 에러는 아래의 **표준 에러 응답 스키마**를 따릅니다. 엔드포인트에 관계없이 동일한 구조를 사용합니다.

```typescript
// Zod 스키마 정의 (서버에서 모든 에러 응답에 적용)
const ErrorResponseSchema = z.object({
  success: z.literal(false),
  data: z.null(),
  error: z.object({
    code: z.string(),                        // 에러 코드 (아래 표 참조)
    message: z.string(),                     // 사용자 친화적 메시지 (한국어)
    details: z.record(z.unknown()).optional() // 필드별 상세 에러 (VALIDATION_ERROR 시 사용)
  }),
  meta: z.null()
});
```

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

> **일관성 보장**: Fastify `setErrorHandler`에서 모든 예외를 잡아 위 형식으로 변환합니다. Zod `ValidationError`는 `VALIDATION_ERROR` 코드로, 알 수 없는 에러는 `INTERNAL_ERROR` 코드로 매핑합니다. 스택 트레이스, DB 쿼리, API 키 등 민감정보는 서버 로그(Pino)에만 기록하고 응답에는 포함하지 않습니다.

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
| `AGENT_NOT_FOUND` | 404 | 에이전트를 찾을 수 없음 |
| `PROJECT_NOT_FOUND` | 404 | 프로젝트를 찾을 수 없음 |
| `DESK_NOT_AVAILABLE` | 409 | 사용 가능한 좌석 없음 |
| `SECRETARY_ALREADY_EXISTS` | 409 | 비서 에이전트 중복 생성 |
| `TEAM_HAS_ACTIVE_MEMBERS` | 409 | 활성 멤버가 있는 팀 해산 불가 |
| `DEPENDENCY_CYCLE_DETECTED` | 422 | 작업 의존성 순환 참조 감지 |
| `AGENT_OFFLINE` | 409 | 대상 에이전트가 오프라인 상태 |
| `MEETING_IN_PROGRESS` | 409 | 에이전트가 미팅 중이라 작업 불가 |
| `MAX_SUBTASK_DEPTH` | 422 | 서브태스크 최대 깊이 초과 |
| `TASK_STATE_INVALID` | 422 | 허용되지 않는 작업 상태 전환 |
| `INTERNAL_ERROR` | 500 | 서버 내부 에러 (민감정보 미포함) |

→ [런타임 채팅](02-runtime-orchestrator.md) | [에이전트 시스템](03-agent-system.md) | [DB 스키마](05-database.md)

---
