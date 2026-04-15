> **Navigation**: [Index](00-index.md) | [Overview](01-overview.md) | [Runtime](02-runtime-orchestrator.md) | [Agents](03-agent-system.md) | [LLM](04-llm-backend.md) | [Database](05-database.md) | [API](06-api.md) | [Frontend](07-frontend-engine.md) | **Ops** | [Impl](09-implementation.md)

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
  - **로그 로테이션**: `pm2-logrotate` 모듈 사용
    ```bash
    pm2 install pm2-logrotate
    pm2 set pm2-logrotate:max_size 50M      # 파일당 최대 50MB
    pm2 set pm2-logrotate:retain 7          # 최근 7개 파일 보관
    pm2 set pm2-logrotate:compress true     # gzip 압축
    pm2 set pm2-logrotate:dateFormat YYYY-MM-DD
    ```
    > **디스크 사용량 추정**: 로그 파일당 최대 50MB × 보관 7개 × 2파일(out+error) = **최대 약 700MB** (비압축 기준). gzip 압축 적용 시 실제 사용량은 약 **70~140MB** (압축률 80~90%). Pino JSON 로그 특성상 압축 효율이 높으므로 디스크 공간 부담은 낮다. `pm2-logrotate:workerInterval` (기본 30초)로 로테이션 검사 주기를 조절할 수 있다.

- **에러 트래킹**: 없음 (Pino 로그 + PM2 로그 파일로 충분)

- **LLM 호출 로깅**: 메타데이터 + 요청/응답 본문 전체 기록
  - 기록 항목: 모델명, 토큰 수(input/output), 비용, 레이턴시, 상태코드, 에이전트ID, 작업ID, 프롬프트/응답 본문
  - 저장: DB 테이블 (`llm_call_logs`)
  - 보관: 10일 후 자동 삭제 (BullMQ `cleanup` 큐, 앱 레벨 배치)
  - `task_events`: 90일 이전 이벤트 아카이빙 (JSON 파일 → 삭제, BullMQ `cleanup` 큐)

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
  - 응답 크기가 1MB 초과 시 Pino 경고 로그 기록 + `system:bootstrap_oversized` 이벤트 발행
  - 2MB 초과 시: 경량화 모드 자동 활성화 — 프로젝트 목록을 최근 5개로 제한, 에이전트 skills 배열 제외 (별도 API로 조회)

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

> **오프사이트 백업 및 보관 전략**:
> 개인 프로젝트 특성상 별도의 원격 백업 인프라(AWS S3, GCS 등)는 구축하지 않으며, 이는 허용 가능한 위험으로 간주한다.
> 다만 로컬 디스크 장애 대비를 위해 다음 중 하나를 선택적으로 적용할 수 있다:
> - **방법 1**: 백업 스크립트에 `rclone sync`를 추가하여 Google Drive/OneDrive 등 클라우드 스토리지에 자동 복제 (무료 용량 내에서 운용)
> - **방법 2**: 외장 드라이브나 NAS에 주 1회 수동 복사
> - **보관 정책**: 로컬 7일 + 오프사이트(적용 시) 30일 보관. 오프사이트 미적용 시 로컬 7일만 유지하되, 중요한 마일스톤(프로젝트 완료 등) 전후로는 수동 백업을 별도 보관한다.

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
   ** 정합성 검증은 단일 트랜잭션 내에서 실행 **:
   ```sql
   BEGIN;
     -- a~d 단계를 순차 실행 (SELECT FOR UPDATE로 경합 방지)
     -- 각 단계의 수정 건수를 카운트하여 로그 기록
   COMMIT;
   -- 트랜잭션 성공 시 Pino 로그: "Data consistency check: {fixed} issues resolved"
   -- 트랜잭션 실패 시 ROLLBACK → Pino 에러 로그 + 사용자 알림
   ```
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

#### Docker Compose 서비스 정의

```yaml
# docker-compose.yml
services:
  postgres:
    image: postgres:17-alpine
    ports:
      - "5432:5432"
    environment:
      POSTGRES_DB: ai_office
      POSTGRES_USER: ${DB_USER:-ai_office}
      POSTGRES_PASSWORD: ${DB_PASSWORD:-ai_office_dev}
    volumes:
      - postgres_data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${DB_USER:-ai_office}"]
      interval: 10s
      timeout: 5s
      retries: 3

  redis:
    image: redis:8-alpine
    ports:
      - "6379:6379"
    volumes:
      - redis_data:/data
      - ./redis.conf:/usr/local/etc/redis/redis.conf
    command: redis-server /usr/local/etc/redis/redis.conf
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 3

  litellm:
    image: ghcr.io/berriai/litellm:main-v1.63.11
    # main-latest 대신 특정 버전 태그 사용 (재현 가능한 빌드 보장)
    # 업데이트 시: 릴리스 노트 확인 후 태그 변경 → docker-compose pull litellm && docker-compose up -d litellm
    ports:
      - "4000:4000"
    volumes:
      - ./litellm_config.yaml:/app/config.yaml
    command: --config /app/config.yaml --port 4000
    environment:
      ANTHROPIC_API_KEY: ${ANTHROPIC_API_KEY}
      OPENAI_API_KEY: ${OPENAI_API_KEY}
      GOOGLE_AI_API_KEY: ${GOOGLE_AI_API_KEY}
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy

volumes:
  postgres_data:
  redis_data:
```

- Ollama는 Docker에 포함하지 않음 — GPU 직접 접근 필요, 호스트에서 별도 실행
- LiteLLM의 API 키는 `.env` 환경변수를 Docker Compose가 자동 주입
- PostgreSQL/Redis healthcheck → LiteLLM이 의존 서비스 정상 확인 후 시작

#### LiteLLM Proxy 설정 (`litellm_config.yaml`)

```yaml
# litellm_config.yaml — LiteLLM Proxy 모델 라우팅 설정
# Docker Compose에서 /app/config.yaml로 마운트

model_list:
  # --- Anthropic ---
  - model_name: claude-haiku-4-5-20251001
    litellm_params:
      model: anthropic/claude-haiku-4-5-20251001
      api_key: os.environ/ANTHROPIC_API_KEY
      max_tokens: 4096
      timeout: 60

  - model_name: claude-sonnet-4-6-20260217
    litellm_params:
      model: anthropic/claude-sonnet-4-6-20260217
      api_key: os.environ/ANTHROPIC_API_KEY
      max_tokens: 8192
      timeout: 120

  - model_name: claude-opus-4-6-20260205
    litellm_params:
      model: anthropic/claude-opus-4-6-20260205
      api_key: os.environ/ANTHROPIC_API_KEY
      max_tokens: 8192
      timeout: 180

  # --- OpenAI ---
  - model_name: gpt-4o
    litellm_params:
      model: openai/gpt-4o
      api_key: os.environ/OPENAI_API_KEY
      max_tokens: 8192
      timeout: 120

  # --- Google ---
  - model_name: gemini/gemini-2.5-flash
    litellm_params:
      model: gemini/gemini-2.5-flash
      api_key: os.environ/GOOGLE_AI_API_KEY
      max_tokens: 8192
      timeout: 120

  # --- Ollama (로컬) ---
  - model_name: ollama/llama3.2
    litellm_params:
      model: ollama/llama3.2
      api_base: http://host.docker.internal:11434  # Docker 내에서 호스트 Ollama 접근
      timeout: 60

litellm_settings:
  drop_params: true           # 모델이 지원하지 않는 파라미터 자동 제거
  set_verbose: false          # 프로덕션에서 상세 로그 비활성화
  cache: false                # LiteLLM 자체 캐시 비활성화 (앱 레벨에서 관리)
  num_retries: 0              # LiteLLM 레벨 재시도 비활성화 (앱 레벨에서 관리)

general_settings:
  master_key: os.environ/LITELLM_API_KEY  # Proxy 인증 키 (선택)
```

- 모델 추가/변경: `litellm_config.yaml` 수정 후 `docker-compose restart litellm`
- Ollama 모델 추가: 호스트에서 `ollama pull <model>` → config에 모델명 추가
- `os.environ/KEY` 구문: LiteLLM이 환경변수에서 자동 로드

#### Redis 설정 (`redis.conf`)

```conf
# redis.conf — Docker Compose에서 마운트
# 경로: ./redis.conf → /usr/local/etc/redis/redis.conf

# --- 메모리 ---
maxmemory 256mb
maxmemory-policy volatile-lru
# volatile-lru: TTL이 설정된 키만 LRU 삭제 대상
# BullMQ 큐 키는 TTL 없으므로 삭제 대상에서 자동 제외
# 캐시 키(routing_cache, rate limiting 등)는 TTL 설정되어 있어 메모리 압박 시 삭제됨

# --- 영속성 ---
save 900 1                      # 15분마다 1건 이상 변경 시 RDB 스냅샷
save 300 10                     # 5분마다 10건 이상 변경 시 RDB 스냅샷
appendonly no                   # AOF 비활성화 (BullMQ 큐는 유실 시 DB에서 재구성 가능)
rdbcompression yes
rdbchecksum yes

# --- 네트워크 ---
bind 0.0.0.0                    # Docker 네트워크 내 접근 허용
protected-mode no               # Docker 내부 전용 (외부 노출 X)
timeout 300                     # 유휴 연결 5분 후 종료

# --- 로깅 ---
loglevel notice                 # 기본 로그 레벨
```

- Redis 데이터 유실 시: 서버 재시작 시 `llm_call_logs`에서 일일 사용량 재계산, BullMQ 대기 작업은 DB `tasks` status='pending'에서 재구성
- `maxmemory 256mb`: 단일 사용자 기준 충분 (BullMQ 큐 + Rate Limit 카운터 + 이벤트 버퍼 + 세션 캐시)

#### 초기 구동 절차

```bash
# ===== 최초 설치 (1회) =====

# 1. 환경변수 설정
cp .env.example .env
# .env에 필수 값 설정: ACCESS_CODE, JWT_SECRET (32자 이상), DATABASE_URL, REDIS_URL
# LLM API 키: ANTHROPIC_API_KEY, OPENAI_API_KEY, GOOGLE_AI_API_KEY (최소 1개)

# 2. 인프라 (PostgreSQL + Redis + LiteLLM)
docker-compose up -d

# 3. 인프라 헬스체크 확인
docker-compose ps                           # 모든 서비스 "Up (healthy)" 확인
docker exec ai-office-postgres pg_isready   # PostgreSQL 준비 완료 확인
docker exec ai-office-redis redis-cli ping  # Redis "PONG" 응답 확인

# 4. 의존성 설치 (Docker 내부 또는 빌드 환경)
npm install              # 루트 + 모든 워크스페이스 패키지 의존성

# 5. DB 마이그레이션 + 시드 데이터
npm run db:migrate     # drizzle-kit migrate
npm run db:seed        # 초기 데이터 삽입

# 6. (선택) Ollama 로컬 모델 준비 — GPU가 필요하므로 호스트에서 실행
# ollama pull llama3.2

# ===== 개발 모드 =====
npm run dev            # Fastify + Vite 동시 실행

# ===== 프로덕션 배포 =====

# 7. 빌드
npm run build          # shared → server → client 순차 빌드

# 8. PM2 설치 및 시작
npm install -g pm2                      # PM2 글로벌 설치 (최초 1회)
pm2 install pm2-logrotate               # 로그 로테이션 모듈 설치 (최초 1회)
pm2 set pm2-logrotate:max_size 50M
pm2 set pm2-logrotate:retain 7
pm2 set pm2-logrotate:compress true

npm run start                           # pm2 start ecosystem.config.cjs

# 9. PM2 시스템 시작 등록 (재부팅 후 자동 실행)
pm2 startup                             # OS별 시작 스크립트 생성 (출력된 명령 실행)
pm2 save                                # 현재 프로세스 목록 저장

# 10. 서버 동작 확인
pm2 status                              # 프로세스 상태 확인 (online 여부)
pm2 logs ai-office-api --lines 20       # 최근 로그로 시작 에러 여부 확인
curl http://localhost:3000/api/system/health   # 헬스체크 응답 확인

# ===== 일상 운영 명령 =====
pm2 restart ai-office-api               # 서버 재시작
pm2 reload ai-office-api                # 무중단 리로드 (graceful)
pm2 stop ai-office-api                  # 서버 중지
pm2 logs ai-office-api --lines 100      # 실시간 로그 확인
pm2 monit                               # CPU/메모리 실시간 모니터링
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

### 환경변수 검증 (서버 시작 시)

서버 `app.ts` 초기화 시 필수 환경변수 존재 여부를 Zod로 검증하고, 누락 시 명확한 에러와 함께 프로세스 종료:

```typescript
// packages/server/src/lib/env.ts
import { z } from 'zod';

const envSchema = z.object({
  // 필수
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  ACCESS_CODE: z.string().min(8, 'ACCESS_CODE must be at least 8 characters'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  // LLM — 최소 1개 프로바이더 키 필요
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  GOOGLE_AI_API_KEY: z.string().optional(),
  // 선택 (기본값 있음)
  PORT: z.coerce.number().default(3000),
  NODE_ENV: z.enum(['development', 'production']).default('development'),
  LITELLM_PROXY_URL: z.string().url().default('http://localhost:4000'),
  OLLAMA_BASE_URL: z.string().url().optional(),
  UPLOAD_DIR: z.string().default('./uploads'),
  UPLOAD_MAX_SIZE_MB: z.coerce.number().default(50),
  LOG_LEVEL: z.string().default('info'),
}).refine(
  (env) => env.ANTHROPIC_API_KEY || env.OPENAI_API_KEY || env.GOOGLE_AI_API_KEY,
  { message: 'At least one LLM API key is required (ANTHROPIC, OPENAI, or GOOGLE)' }
);

export const env = envSchema.parse(process.env);
// 검증 실패 시 ZodError → 누락 필드 목록 출력 + process.exit(1)
```

- 서버 시작 첫 줄에서 `env` import → 검증 실패 시 즉시 종료 (DB/Redis 연결 전)
- Zod 에러 메시지에 필드명과 누락 원인 명시 → 디버깅 용이
- **UPLOAD_DIR 디렉토리 초기화**: 환경변수 검증 직후, Fastify 서버 시작 전에 `UPLOAD_DIR` 경로 존재 여부 확인 → 없으면 `fs.mkdirSync(env.UPLOAD_DIR, { recursive: true })` 로 자동 생성. 생성 실패 시 (권한 문제 등) Pino 에러 로그 + `process.exit(1)`. `BACKUP_DIR`도 동일하게 초기화.

### 데이터 마이그레이션

- **스키마 변경 전략**: Drizzle Kit (Drizzle ORM 내장 마이그레이션 도구)
  - `drizzle-kit generate` → SQL 마이그레이션 파일 자동 생성
  - `drizzle-kit migrate` → 적용

→ [기술 스택](01-overview.md#기술-스택) | [DB 운영 전략](05-database.md#db-운영-전략)

---
