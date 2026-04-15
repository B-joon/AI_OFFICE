# Phase 2: Runtime Orchestrator + Chat/Project/Task Core — TODO

> **Source**: `docs/architecture/09-implementation.md` Phase 2
> **Depends on**: Phase 1 fully completed (#1~#25)
> **References**: 02-runtime-orchestrator.md, 04-llm-backend.md, 06-api.md, 07-frontend-engine.md

---

## Server Infrastructure

### #26 — Authentication System (Access Code + JWT)
- [x] **Status**: done
- **Blocked by**: Phase 1 (#4 Fastify server)
- **Files**: `packages/server/src/routes/auth.ts` (new), `packages/server/src/plugins/auth.ts` (new), `packages/server/src/services/auth.ts` (new)
- **Changes**:
  - [x] `POST /api/auth/login` — Body: `{ accessCode: string }`. Compare with env.ACCESS_CODE → match: generate JWT via `@fastify/jwt` (expiresIn: '24h'), mismatch: `UNAUTHORIZED` error
  - [x] `POST /api/auth/verify` — Verify JWT from Authorization Bearer header → valid: `{ valid: true }`, expired/invalid: `UNAUTHORIZED`
  - [x] `auth.ts` plugin — Register `@fastify/jwt` (secret: env.JWT_SECRET). `fastify.authenticate` decorator as protected route middleware. Apply to all `/api/*` routes except `/api/auth/*` and `/api/system/health`
- **Key Specs**:
  - JWT payload: `{ iat, exp }` (no userId needed — single user system)
  - No Refresh Token — re-enter access code on expiry
  - No password hashing (direct env var comparison)
- **Verification**: Correct code → JWT returned, wrong code → 401, expired JWT → 401

---

### #27 — API Response Format & Error Handler & Rate Limiting
- [x] **Status**: done
- **Blocked by**: Phase 1 (#4 Fastify server)
- **Files**: `packages/server/src/plugins/response.ts` (new), `packages/server/src/plugins/rate-limit.ts` (new), `packages/server/src/lib/errors.ts` (new)
- **Changes**:
  - [x] Standard response wrapper — success: `{ success: true, data, error: null, meta }`, error: `{ success: false, data: null, error: { code, message, details }, meta: null }`. `meta`: offset → `{ total, page, limit }`, cursor → `{ nextCursor, hasPrev, hasNext }`
  - [x] `setErrorHandler` — Zod ValidationError → `VALIDATION_ERROR` (400), `@fastify/jwt` Unauthorized → `UNAUTHORIZED` (401), custom AppError → corresponding code, unclassified → `INTERNAL_ERROR` (500, no stack trace)
  - [x] `@fastify/rate-limit` (Redis-based) — `POST /api/auth/login` 5/min, `POST /api/chat/send` 30/min, file upload 10/min, other writes 60/min, GET 120/min. Exceed → 429 + `Retry-After` header (seconds)
  - [x] `@fastify/cors` — origin: env.CORS_ORIGIN (comma-separated multiple), methods: GET/POST/PATCH/DELETE/OPTIONS, credentials: true
  - [x] `@fastify/compress` — gzip compression, apply only to responses ≥ 1KB
- **Key Specs**:
  - AppError class: `constructor(code: string, message: string, statusCode: number, details?: Record)`
  - Error code constants: `VALIDATION_ERROR`, `UNAUTHORIZED`, `NOT_FOUND`, `BUDGET_EXCEEDED`, `RATE_LIMITED`, `LLM_TIMEOUT`, `LLM_ERROR`, `AGENT_NOT_FOUND`, `PROJECT_NOT_FOUND`, `TASK_STATE_INVALID`, etc.
- **Verification**: Invalid input → standard error format, Rate limit exceeded → 429, gzip response confirmed

---

### #28 — WebSocket Server (Real-time Event Infrastructure)
- [x] **Status**: done
- **Blocked by**: #26 (JWT auth)
- **Files**: `packages/server/src/ws/server.ts` (new), `packages/server/src/ws/event-emitter.ts` (new), `packages/server/src/ws/event-buffer.ts` (new)
- **Changes**:
  - [x] Register `@fastify/websocket` — path `ws://host/ws?token=<JWT>&lastSeq=<N>`. Verify JWT on connect (query param). Allow multiple tabs (broadcast same events to all connections)
  - [x] Heartbeat — server→client ping every 30s, disconnect after 3 missed responses
  - [x] `event-emitter.ts` — `broadcastEvent(event: string, data: T)`: Redis INCR `ws:seq` for monotonic seq → wrap as `WsEvent<T>` → JSON.stringify send to all active connections. Simultaneously RPUSH to `ws:event_buffer` LIST
  - [x] `event-buffer.ts` — Gap recovery on reconnect: LRANGE by lastSeq → filter by seq → batch deliver (emit `system:full_refresh` if > 1,000 items). Offline 1+ hour → full_refresh. BullMQ repeat job (every 10 min) LTRIM items older than 1 hour
- **Key Specs**:
  - `WsEvent<T>`: `{ event: string, seq: number, data: T, timestamp: string(ISO8601) }`
  - Redis keys: `ws:seq` (global single, permanent, no TTL), `ws:event_buffer` (single LIST, max ~10,000 items)
  - Short-term server memory cache of LRANGE results on mass reconnect (TTL 5s)
  - Max 64KB per event, truncate + `[truncated]` if exceeded
- **Verification**: WS connect success, event received, gap recovery on reconnect, heartbeat working

---

### #29 — BullMQ Queue Infrastructure (6 Queues + Worker Base)
- [x] **Status**: done
- **Blocked by**: Phase 1 (#2 Docker Redis)
- **Files**: `packages/server/src/queues/index.ts` (new), `packages/server/src/queues/llm-worker.ts` (new), `packages/server/src/queues/cleanup-worker.ts` (new)
- **Changes**:
  - [x] Create 6 queues — `llm-tasks` (runtime LLM calls, priority 1-4), `dlq:llm-tasks` (DLQ, auto-move after 3 retries), `dev-tasks` (dev task requests), `dev-results` (dev result returns), `meeting-scheduler` (meeting cron), `cleanup` (batch cleanup, daily 02:00)
  - [x] `llm-worker.ts` — Worker base: `concurrency=5` (global concurrent request cap), priority processing (BullMQ priority option). DLQ move: max 3 retries, exponential backoff (5s→15s→45s)
  - [x] Priority preemption — priority 1 entry → `moveToDelayed` priority 4 active jobs (5-min safety net), restore immediately after priority 1 completes. Track via Redis SET `preempted:llm-tasks`
  - [x] `cleanup-worker.ts` — Batch delete base structure (detailed logic implemented in Phase 7)
- **Key Specs**:
  - Priorities: 1=user direct, 2=user-triggered, 3=agent auto, 4=background
  - On DLQ entry: emit `queue:dlq_added` WebSocket event
  - BullMQ `Queue.add(name, data, { priority, attempts: 3, backoff: { type: 'exponential', delay: 5000 } })`
- **Verification**: Queue creation confirmed, priority order processing, DLQ move, preemption working

---

### #30 — Bootstrap API (App Initial Load Batch)
- [x] **Status**: done
- **Blocked by**: #26, #28, Phase 1 (#5~#17 DB + types)
- **Files**: `packages/server/src/routes/system.ts` (new), `packages/server/src/services/system.ts` (new)
- **Changes**:
  - [x] `GET /api/system/bootstrap` — Single call returns all store hydration data: `{ agents[], projects[], teams[], activeProject, activeMeetings[], budget{}, providers[], queue{}, officeLayout{} }`
  - [x] `activeProject`: most recent updated_at status='active' project details (tasks, team included), null if none
  - [x] `providers[]`: per-provider `{ provider, isEnabled, isConnected, keyConfigured, keyMasked, rpmLimit, tpmLimit, maxConcurrent, internalRatio }`. isConnected from Redis cache (60s interval ping)
  - [x] `officeLayout`: server memory cache (office-layout.json)
- **Key Specs**:
  - Reduce N individual API calls → 1 call to minimize initial load
  - `@fastify/compress` gzip applied (large response)
  - `keyMasked`: `sk-ant-...****` format (mask all but last 4 chars)
  - Response > 1MB → emit `system:bootstrap_oversized` event (lightweight mode guidance)
- **Verification**: Authenticated bootstrap call → full data returned, gzip compression confirmed

---

## Budget & Cost

### #31 — Budget Control Service (Redis pre-debit + Warning/Block)
- [x] **Status**: done
- **Blocked by**: Phase 1 (#15 budget_settings table), #29 (BullMQ)
- **Files**: `packages/server/src/services/budget.ts` (new)
- **Changes**:
  - [x] `checkBudget(estimatedCost)` — Redis atomic pre-debit: `INCRBYFLOAT budget:daily:{date} estimatedCost` → compare with DB budget_settings.daily_limit_usd. Exceeded: DECRBYFLOAT rollback + reject
  - [x] Warning/block thresholds — warning_threshold (default 80%) reached → pause priority 3,4 tasks + emit `budget:warning` WS event. block_threshold (default 100%) reached → allow only priority 1 + emit `budget:exceeded` event
  - [x] Budget reset — budget_settings.reset_hour (default 0:00) + timezone → Redis key expiry. BullMQ repeat job checks every minute → on reset time: DEL Redis counter + emit `budget:reset` event
  - [x] `recordActualCost(actualCost, estimatedCost)` — After LLM call completion: correct difference (refund or additional deduction, Redis atomic)
- **Key Specs**:
  - Redis key: `budget:daily:{YYYY-MM-DD}` (daily cumulative cost, TTL 48h)
  - TOCTOU prevention: pre-debit pattern (pre-deduct estimate → call → correct with actual)
  - allow_over_budget=true → warn only, no blocking
- **Verification**: Budget 80% → warning event, 100% → blocking behavior, reset clears counter

---

### #32 — Budget API (Settings Query/Update/Reset/Report)
- [x] **Status**: done
- **Blocked by**: #31, #27 (API format)
- **Files**: `packages/server/src/routes/budget.ts` (new)
- **Changes**:
  - [x] `GET /api/budget` — Query all budget_settings (by scope) + today's usage (Redis `budget:daily:{today}`)
  - [x] `PATCH /api/budget` — Body: `{ dailyLimitUsd?, warningThreshold?, blockThreshold?, allowOverBudget?, resetHour?, timezone?, scope? }`. Zod: dailyLimit > 0, warning <= block (1-100). DB update + emit `budget:updated` WS event
  - [x] `POST /api/budget/reset` — Force delete Redis daily counter + emit `budget:reset` event
  - [x] `GET /api/budget/report?period=day|week|month` — Aggregate from daily_usage_summary table. Return per-model/per-agent cost analysis
- **Key Specs**:
  - Zod: `dailyLimitUsd: z.number().positive()`, `warningThreshold: z.number().int().min(1).max(100)`
  - `.refine(d => d.warningThreshold <= d.blockThreshold)` cross-validation
- **Verification**: GET → current budget + usage, PATCH → settings update reflected, report aggregation accuracy

---

## LLM Call Service

### #33 — LLM Call Service (LiteLLM Proxy Integration)
- [x] **Status**: done
- **Blocked by**: Phase 1 (#2 LiteLLM Docker, #12 llm_call_logs), #31 (budget control)
- **Files**: `packages/server/src/services/llm.ts` (new), `packages/server/src/services/llm-stream.ts` (new)
- **Changes**:
  - [x] `callLlm(options)` — OpenAI SDK compatible (baseURL: LITELLM_PROXY_URL). model/messages/max_tokens/stream params. Pre-call `checkBudget()` → call → result/error → INSERT `llm_call_logs` + `recordActualCost()`
  - [x] Retry policy — Retryable errors (429, 500, 502, 503, timeout): max 2 retries, exponential backoff 1s→4s. Non-retryable (400, 401, 403): immediate fail, 401/403 instant user notification
  - [x] Timeouts — Per-model: Haiku 60s/120s(complex), Sonnet 120s/300s, Opus 180s/600s, GPT-4o 120s/300s, Gemini Flash 120s/300s, Ollama 60s/180s. At 80% mark: notify user "Waiting for response"
  - [x] `llm-stream.ts` — `stream: true` mode: LLM token stream → deliver chunks via `chat:agent_typing` WS event → after completion: record total token count in llm_call_logs
- **Key Specs**:
  - Token estimate: tiktoken approximation (input), 50% of max_tokens (output estimate)
  - Cost calculation: `(tokens_input × input_cost / 1M) + (tokens_output × output_cost / 1M)` — reference model_pricing table
  - prompt/response > 10,000 chars: truncate + `[truncated]` (when saving to llm_call_logs)
  - Budget blocked → return `BUDGET_EXCEEDED` (402)
- **Verification**: LLM call → response received, cost recorded, streaming chunks delivered, timeout behavior

---

### #34 — LLM Settings API (Provider/Pricing/Usage)
- [x] **Status**: done
- **Blocked by**: #27, Phase 1 (#15 provider_settings + model_pricing)
- **Files**: `packages/server/src/routes/llm.ts` (new), `packages/server/src/services/provider.ts` (new)
- **Changes**:
  - [x] `GET /api/llm/providers` — Query provider_settings + key existence from env + masking (`sk-ant-...****`). isConnected: Redis cache (60s interval ping result)
  - [x] `POST /api/llm/providers/:provider/test` — Lightweight ping to provider (Haiku "Hi" or list models). Result: connected/failed + latency_ms
  - [x] `GET /api/llm/usage?period=today|week|month` — Aggregate daily_usage_summary. `GET /api/llm/usage/today` shortcut
  - [x] `PATCH /api/llm/providers/:provider/settings` — Change rpmLimit, tpmLimit, internalRatio, maxConcurrent, isEnabled. DB update + emit `provider:settings_changed` WS event
  - [x] `GET /api/llm/pricing`, `PATCH /api/llm/pricing/:model` — Query/update model_pricing
- **Key Specs**:
  - API keys managed only in .env — no key add/change on settings page (guidance text only)
  - Zod: rpmLimit `z.number().int().min(1).max(100_000).nullable()`, tpmLimit `z.number().int().min(100).max(10_000_000).nullable()`
- **Verification**: Provider list + connection status, test ping success/fail, pricing update reflected

---

## Agent System

### #35 — Agent CRUD API & Service
- [x] **Status**: done
- **Blocked by**: #26, #27, #28, Phase 1 (#5 agents, #10 skills)
- **Files**: `packages/server/src/routes/agents.ts` (new), `packages/server/src/services/agent.ts` (new)
- **Changes**:
  - [x] `POST /api/agents` — Body: `{ name, role, personality?, skills?, llmModel?, characterConfig? }`. Auto-assign seat: first empty seat from office-layout.json. No empty seats → `DESK_NOT_AVAILABLE` (409). role='secretary' duplicate → `SECRETARY_ALREADY_EXISTS` (409). Initial skills INSERT + emit `agent:created` WS event
  - [x] `GET /api/agents` — Query: `?status=&role=`. Include skills, current task ID. `GET /api/agents/:id` — skill details + current task info
  - [x] `PATCH /api/agents/:id` — Change name, personality, llm_model, status(idle↔offline only), character_config. Manual change to working/meeting/learning → `VALIDATION_ERROR`. Emit `agent:updated` WS event
  - [x] `DELETE /api/agents/:id` — is_deleting=true → wait for in-progress tasks to complete → cascade skills/chat → delete agents + release seat + emit `agent:deleted` WS event (include reassignedTasks count)
- **Key Specs**:
  - personality max 2,000 chars (Zod `z.string().max(2000)`)
  - Status API change: only idle↔offline allowed, others are system-transition only
  - `GET /api/agents/:id/stats` — AgentStats computed: taskThroughput, qualityScore, avgResponseTime, errorRate (based on task_events + llm_call_logs aggregation)
  - `GET /api/agents/:id/history` — task_events WHERE agent_id, pagination
- **Verification**: Agent created → seat assigned, CRUD working, Secretary duplicate blocked

---

### #36 — Agent Personality Prompt System (3-layer)
- [x] **Status**: done
- **Blocked by**: #35
- **Files**: `packages/server/src/config/agent-prompts.ts` (new), `packages/server/src/services/prompt-builder.ts` (new)
- **Changes**:
  - [x] `agent-prompts.ts` — Define Layer 1 base prompt constants for 7 roles: Secretary(routing specialist), Developer(code quality), Designer(UX), Planner(roadmap), Reviewer(critical review), Researcher(data-driven), Custom(empty string)
  - [x] `prompt-builder.ts` — `buildSystemPrompt(agent, task?, project?)`: combine Layer1(role prompt) + Layer2(agent.personality) + Layer3(skill-level autonomous scope context)
  - [x] Token budget allocation — role(5%) + personality(5%) + skills(5%) + project/task(15%) + files(20%) + conversation history(30%) + output buffer(20%). Estimate total tokens, reduce conversation history by 5-message steps to stay within 100%
- **Key Specs**:
  - Layer3 template: "You are {skillType} level {level}. Can create subtasks up to {depth} levels deep..."
  - Adaptive window: Haiku max 50 messages, Ollama max 20 messages, Gemini Flash max 100 messages
  - On chat response: reduce file ratio (20%→10%) → expand conversation history (30%→40%)
- **Verification**: Per-role prompt generated, combined within token budget, Custom agent Layer2 applied

---

### #37 — Secretary Agent Routing Service
- [x] **Status**: done
- **Blocked by**: #33 (LLM call), #35 (agent service)
- **Files**: `packages/server/src/services/secretary-router.ts` (new)
- **Changes**:
  - [x] Secretary LLM call (Haiku) — user message + agent list(name, role, status, skills) → `{ targetAgentId, confidence(0.0-1.0), reasoning }` response. Zod: `z.object({ targetAgentId: z.string().uuid(), confidence: z.number().min(0).max(1), reasoning: z.string() })`
  - [x] Confidence branching — ≥0.9: assign immediately without confirmation. 0.7~0.9: request user confirmation + auto-assign after 30s timeout. 0.5~0.7: delegate to algorithm scoring (#38). <0.5: request user direct assignment
  - [x] Zod validation fail → keyword fallback routing (regex: code|dev|bug→Developer, design|UI→Designer, plan|schedule→Planner, review|check→Reviewer, research|analyze→Researcher). Fallback also fails → request user direct assignment
  - [x] Secretary offline → disable Auto-Routed Chat + activate keyword fallback + check routing cache (Redis `routing_cache:{projectId}:{keywords}`, TTL 24h)
- **Key Specs**:
  - 3 consecutive Secretary failures → auto-switch to offline + user notification
  - Match fail (0 candidates): all offline → notify, all in meeting → queue message (max 10 min wait), 0 skills → request direct assignment
- **Verification**: Message routing → confidence-based branching, fallback routing, offline handling

---

### #38 — Agent Matcher Algorithm (Weighted Sum Scoring)
- [x] **Status**: done
- **Blocked by**: #35
- **Files**: `packages/server/src/services/agent-matcher.ts` (new)
- **Changes**:
  - [x] `matchAgent(role, projectId?)` — Filter candidates by role (exclude meeting/offline). Weighted sum of 3 metrics: skill proficiency(50%): proficiency/100, current workload(30%): 1-(activeTasks/MAX_TASKS=5), availability(20%): idle=1.0, working=0.5
  - [x] Final score: `skill×0.5 + workload×0.3 + availability×0.2` (0.0~1.0)
  - [x] Tie-breaking: ① higher skill level ② earlier created_at
  - [x] Atomic assignment: `SELECT FOR UPDATE SKIP LOCKED` → set assigned_agent_id + change status
- **Key Specs**:
  - Skill matching: query by skill type identified by LLM for the role (e.g., Developer → 'coding', Designer → 'design')
  - activeTasks: `SELECT COUNT(*) FROM tasks WHERE assigned_agent_id = ? AND status IN ('assigned', 'in_progress')`
  - 0 candidates → return null → caller handles user guidance
- **Verification**: Scoring accuracy, tie-breaking priority, atomic assignment working

---

## Chat System

### #39 — Chat API (Message CRUD)
- [x] **Status**: done
- **Blocked by**: #26, #27, #28, Phase 1 (#8 chat_messages)
- **Files**: `packages/server/src/routes/chat.ts` (new), `packages/server/src/services/chat.ts` (new)
- **Changes**:
  - [x] `POST /api/chat/send` — Body: `{ projectId, content(max 10,000 chars), channel('general'|'direct'), targetAgentId?, metadata? }`. channel=general + no targetAgentId → Secretary auto-route (#37). channel=direct + targetAgentId → direct deliver. targetAgentId offline → `VALIDATION_ERROR`. INSERT chat_messages + emit `chat:new_message` WS event
  - [x] `GET /api/chat/:projectId` — Cursor-based pagination: `?cursor=<UUID>&limit=50&direction=backward`. UUID + created_at composite sort. Response: `{ data: ChatMessage[], meta: { nextCursor, hasPrev, hasNext } }`
  - [x] `GET /api/chat/:projectId/messages/:agentId` — Direct Chat history (same pagination)
  - [x] `GET /api/chat/:projectId/search?q=&limit=20` — pg_trgm ILIKE search, include 1 message before/after each match
  - [x] `DELETE /api/chat/messages/:id` — Only sender_type='user' allowed, soft-replace content with "[Deleted message]" + emit `chat:message_deleted` WS event
- **Key Specs**:
  - Cursor approach: UUID cursor instead of offset (prevents duplicates/gaps on real-time inserts)
  - metadata Zod: `z.object({ mentionedAgentIds?, fileRefs?, routedFrom?, taskId?, meetingId? }).partial().optional()`
  - `DELETE /api/chat/:projectId?confirm=true` — full hard delete (missing confirm → 400)
- **Verification**: Message send/query/search/delete, cursor pagination accuracy

---

### #40 — Auto-Routing Chat Flow (End-to-End)
- [x] **Status**: done
- **Blocked by**: #37 (secretary routing), #38 (matcher), #39 (chat API), #33 (LLM call), #36 (prompt)
- **Files**: `packages/server/src/services/chat-flow.ts` (new)
- **Changes**:
  - [x] Auto-Route flow — ① receive user message → ② call Secretary routing (#37) → ③ branch by confidence (immediate/confirm/scoring/direct) → ④ assign agent → ⑤ agent LLM call (buildSystemPrompt + conversation history + project context) → ⑥ INSERT response to chat_messages + WS event
  - [x] Direct Chat flow — targetAgentId specified → direct agent LLM call (skip routing)
  - [x] Context injection on agent LLM call — system prompt(3-layer) + recent conversation history (sliding window 50) + current task info + project files (within 20% token budget)
  - [x] Agent status transition: idle → working (LLM call start) → idle (response complete). Emit `agent:status_changed` WS event
- **Key Specs**:
  - Project file injection priority: files mentioned in task description > recently uploaded > rest
  - Large files: > 50% of file budget → include only first part + `[truncated]`
  - Routing result system message: "Routed to agent X. (Reason: {reasoning})"
- **Verification**: Auto-Route → agent assigned → LLM response → displayed in chat, Direct Chat working

---

### #41 — Chat Streaming Pipeline
- [x] **Status**: done
- **Blocked by**: #40, #28 (WebSocket)
- **Files**: `packages/server/src/services/llm-stream.ts` (modify)
- **Changes**:
  - [x] LLM `stream: true` → receive token chunks server-side → deliver via `chat:agent_typing` WS event: `{ projectId, agentId, isTyping: true, chunk: "token" }`
  - [x] Streaming start: `isTyping: true` (no chunk) → middle: append chunk → complete: `isTyping: false` + `chat:new_message` (full message)
  - [x] Max 200 chars/chunk. After streaming complete: record total token count in llm_call_logs
  - [x] Server-side stream interruption detection: no chunk for 30s → timeout → error handling
- **Key Specs**:
  - Streaming ON for chat responses only, background tasks/meeting speech OFF
  - Canvas during streaming: typing animation + "..." speech bubble
- **Verification**: Per-token streaming received, progressive rendering on frontend, confirmed message on complete

---

## Project Management

### #42 — Project CRUD API & Service
- [x] **Status**: done
- **Blocked by**: #26, #27, Phase 1 (#6 projects)
- **Files**: `packages/server/src/routes/projects.ts` (new), `packages/server/src/services/project.ts` (new)
- **Changes**:
  - [x] `POST /api/projects` — Body: `{ name, description, teamId? }`. INSERT projects (status='planning') + emit `project:created` WS event
  - [x] `GET /api/projects?status=` — Project list (deleted_at IS NULL), include team/task summary. `GET /api/projects/:id` — details + team + task list
  - [x] `PATCH /api/projects/:id` — Change name, description, status, pipeline status. Status transition validation (#44), restore: `{ restore: true }` → reset deleted_at to NULL. Emit `project:updated`/`project:pipeline_changed` WS events
  - [x] `DELETE /api/projects/:id` — Soft delete (set deleted_at). Preserve related tasks/chat/files. Emit `project:deleted` WS event
- **Key Specs**:
  - Soft-deleted projects cannot transition state → restore first
  - Pipeline approval: `{ pipelineStepStatus: "approved" }` → auto-advance to next step
  - Pipeline revision: `{ pipelineStepStatus: "revision_requested", feedback: "..." }`
- **Verification**: CRUD working, soft delete/restore, pipeline approve/revision

---

### #43 — Project File API (Upload/Download/Delete)
- [x] **Status**: done
- **Blocked by**: #42, Phase 1 (#14 project_files)
- **Files**: `packages/server/src/routes/project-files.ts` (new), `packages/server/src/services/file.ts` (new)
- **Changes**:
  - [x] `POST /api/projects/:id/files` — Multipart upload (max 50MB). Security: ① UUID filename replacement, ② MIME type validation, ③ Magic byte validation (file-type library), ④ Block executables (.exe, .sh, .bat, etc.). Save to UPLOAD_DIR with UUID filename, store original filename in DB. Emit `project:file_uploaded` WS event
  - [x] `GET /api/projects/:id/files` — File list (filename, mimeType, sizeBytes, createdAt)
  - [x] `GET /api/files/:fileId/download` — Content-Disposition: attachment + X-Content-Type-Options: nosniff
  - [x] `DELETE /api/files/:fileId` — Delete from filesystem + DB delete + emit `project:file_deleted` WS event
  - [x] PDF text extraction — Async on upload: pdf-parse → metadata.extractedText (max 50,000 chars). On failure: reference filename only + warn log
- **Key Specs**:
  - Allowed MIME: text/*, image/png|jpeg|gif|webp, application/pdf|zip|json
  - filepath: store UUID only, full path = runtime UPLOAD_DIR + filepath
  - Rate Limit: 10/min (file upload)
- **Verification**: File upload → UUID stored, download, MIME blocked, PDF text extracted

---

### #44 — Project State Transition Service
- [x] **Status**: done
- **Blocked by**: #42
- **Files**: `packages/server/src/services/project-lifecycle.ts` (new)
- **Changes**:
  - [x] State transition matrix — planning→active(team required), planning→completed(early close), active→paused, active→completed, paused→active(resume), paused→completed, completed→active(reactivate, pipeline reset). Forbidden transitions → `VALIDATION_ERROR`
  - [x] Paused behavior — In-progress tasks: wait for LLM complete → revert to pending + emit `task:paused`. Queued tasks: block queue execution. Agents: return to idle. Chat: allow user sends, block agent responses. Meetings: keep scheduled, skip if not active on cron check
  - [x] Resume (paused→active) — Auto-resume pending tasks + emit `task:resumed`, restore meeting schedule (next cron cycle), reassign agents
  - [x] completed→active — Reset pipeline_step and pipeline_step_status to NULL (update workflow)
- **Key Specs**:
  - planning→active: requires min 1 team assigned (else `VALIDATION_ERROR`)
  - Soft-deleted projects: no state transitions allowed
- **Verification**: Allowed transitions succeed, forbidden transitions rejected, paused task/agent behavior

---

## Task System

### #45 — Task CRUD API & Service
- [x] **Status**: done
- **Blocked by**: #26, #27, Phase 1 (#7 tasks), #42 (project)
- **Files**: `packages/server/src/routes/tasks.ts` (new), `packages/server/src/services/task.ts` (new)
- **Changes**:
  - [x] `POST /api/tasks` — Body: `{ projectId, title, description, assignedAgentId?, parentTaskId?, priority?, complexity? }`. Subtask: if parentTaskId, calculate depth (parent depth+1, max 3 → `MAX_SUBTASK_DEPTH`). Cycle detection (#47). INSERT + task_events 'created' + emit `task:created` WS event
  - [x] `GET /api/tasks?projectId=&status=&page=&limit=` — Offset-based pagination (default 20, max 100). Include subtasks, event history (`GET /api/tasks/:id`)
  - [x] `PATCH /api/tasks/:id` — Change status, assigned agent (#46 state transition validation)
  - [x] `DELETE /api/tasks/:id` — Cascade delete subtasks
  - [x] `GET /api/tasks/:id/events?page=&limit=` — task_events timeline
- **Key Specs**:
  - priority default 3 (agent auto), complexity default 'simple'
  - createdBy: 'user' (API call) or 'agent' (agent subtask decomposition)
- **Verification**: Task CRUD, subtask depth limit, pagination accuracy

---

### #46 — Task State Transition Engine
- [x] **Status**: done
- **Blocked by**: #45
- **Files**: `packages/server/src/services/task-state-machine.ts` (new)
- **Changes**:
  - [x] State transition matrix — pending→assigned(agent assigned), assigned→pending(unassign), assigned→in_progress(start), assigned→failed(offline), in_progress→pending(paused), in_progress→review, in_progress→completed, in_progress→failed(error), review→in_progress(feedback), review→completed(pass), review→failed, failed→pending(retry/delegate), pending→failed(project cancel). Forbidden transitions → `TASK_STATE_INVALID` (422)
  - [x] Atomic assignment — `SELECT FOR UPDATE SKIP LOCKED` pattern to prevent concurrent assignment
  - [x] On status change: INSERT task_events + emit corresponding WS event (task:assigned, task:progress, task:completed, task:failed, etc.)
  - [x] Agent status sync: assigned → agent.status='working' + emit `agent:status_changed`, completed/failed → agent.status='idle'
- **Key Specs**:
  - completed is final state (no revert)
  - failed→assigned/in_progress direct transition not allowed (must go through pending)
  - Transaction: task status + agent status + event record in single DB transaction
- **Verification**: Allowed transitions succeed, forbidden rejected, atomic assignment, agent status sync

---

### #47 — Task Dependency Cycle Detection (DFS)
- [x] **Status**: done
- **Blocked by**: #45, Phase 1 (#7 task_dependencies)
- **Files**: `packages/server/src/services/dependency-checker.ts` (new)
- **Changes**:
  - [x] `detectCycle(taskId, newDependencyId)` — DFS-based cycle detection: visited Set + stack, MAX_DEPTH=10, TIMEOUT_MS=5000. Search both parentTaskId + task_dependencies
  - [x] Cycle found → `DEPENDENCY_CYCLE_DETECTED` (422) + path info included
  - [x] Timeout/depth exceeded → reject dependency add (safe side) + warning log
  - [x] Failed dependency detection — if dependency target is in failed state → warning notification
- **Key Specs**:
  - Call on both subtask creation + dependsOn assignment
  - DB query: `SELECT depends_on_id FROM task_dependencies WHERE task_id = ?` + `SELECT parent_task_id FROM tasks WHERE id = ?`
- **Verification**: Cycle detected → rejected, depth exceeded → rejected, valid dependency → allowed

---

### #48 — Task Execution Engine (BullMQ Worker + LLM)
- [x] **Status**: done
- **Blocked by**: #29 (BullMQ), #33 (LLM), #36 (prompt), #46 (state transition)
- **Files**: `packages/server/src/services/task-executor.ts` (new), `packages/server/src/queues/llm-worker.ts` (modify)
- **Changes**:
  - [x] `executeTask(task, agent)` — Build agent prompt (#36) + inject task context → LLM call (#33) → parse result → save task.result JSONB + task_events 'completed'/'failed' + WS event
  - [x] BullMQ `llm-tasks` Worker — receive task from queue → budget validation (#31) → LLM call → save result. On fail: error_count++ + update last_error
  - [x] Retries — > 3 retries → move to DLQ + emit `task:escalated` WS event ("Error repeated, escalating to user")
  - [x] Progress reporting — extract progress from agent LLM response → INSERT task_events 'progress' + emit `task:progress` WS event. Clamp value: `Math.max(0, Math.min(100, progress))`, non-integer → `Math.round()`
- **Key Specs**:
  - Progress priority: subtask-based > agent-reported > step-based fallback (pending=0, assigned=10, in_progress=50, review=80, completed=100)
  - TaskResult: `{ summary, artifacts?, metadata? }`
  - task:completed result > 50,000 chars: deliver only summary via WS, fetch details via REST
- **Verification**: Task queue → LLM call → result saved → WS event, retry/DLQ behavior

---

### #49 — Task Feedback API (approve/reject/delegate) + Event Recording
- [x] **Status**: done
- **Blocked by**: #45, #46
- **Files**: `packages/server/src/routes/tasks.ts` (modify)
- **Changes**:
  - [x] `POST /api/tasks/:id/approve` — task_events 'approved' + emit `task:approved` WS event (include skillType → trigger skill growth)
  - [x] `POST /api/tasks/:id/reject` — Body: `{ feedback }`. task_events 'rejected' + emit `task:rejected` WS event (deliver feedback)
  - [x] `POST /api/tasks/:id/delegate` — Body: `{ toAgentId, reason? }`. toAgentId offline → `AGENT_OFFLINE` (409). Release current agent (→idle) → reset error_count 0 → assign new agent (→assigned). Preserve last_error (for new agent reference). Order: `task:delegated` → `agent:status_changed` → `task:assigned`
  - [x] Record all status changes in task_events (event_type + agent_id + data JSONB)
- **Key Specs**:
  - Delegation event order: ① task:delegated → ② agent:status_changed(from→idle) → ③ task:assigned(to)
  - approve → trigger skill proficiency increase logic (detailed in Phase 5, emit event only here)
- **Verification**: approve/reject/delegate API working, event recorded, delegation order

---

## System API

### #50 — System Status API (health, queue, DLQ)
- [x] **Status**: done
- **Blocked by**: #27, #29
- **Files**: `packages/server/src/routes/system.ts` (modify)
- **Changes**:
  - [x] `GET /api/system/health` — PostgreSQL `SELECT 1` + Redis `PING` (30s cache). Status: ok (both up), degraded (PG up + Redis down), critical (PG down). diskUsage: UPLOAD_DIR size
  - [x] `GET /api/system/queue` — BullMQ queue status: `{ waiting, active, completed, failed, deadLetter }`
  - [x] `GET /api/system/queue/dlq` — DLQ job list (with details)
  - [x] `POST /api/system/queue/dlq/:jobId/retry` — Manual DLQ retry (min 10s interval, reset error_count 0, restore priority). `DELETE /api/system/queue/dlq/:jobId` — Delete DLQ job
  - [x] `POST /api/system/cache/invalidate` — Body: `{ targets: ["routing_cache", "codemap", ...] }`. Delete specified Redis key patterns
- **Key Specs**:
  - health requires no auth (excluded from auth middleware)
  - DLQ manual retry: re-enter DLQ on retry failure (auto 3 retries applied)
- **Verification**: health OK/degraded/critical, queue status accurate, DLQ retry/delete

---

## Frontend

### #51 — WebSocket Client & Event Handler
- [x] **Status**: done
- **Blocked by**: #28, Phase 1 (#20 authStore)
- **Files**: `packages/client/src/lib/ws-client.ts` (new), `packages/client/src/lib/ws-handler.ts` (new)
- **Changes**:
  - [x] `ws-client.ts` — WebSocket connection management: `ws://host/ws?token=<JWT>&lastSeq=<N>`. Auto-reconnect (exponential backoff 1s→2s→4s, max 30s). Pong response. On reconnect: send lastSeq → gap recovery
  - [x] `ws-handler.ts` — Event dispatcher: parse WsEvent → validate seq (drop stale) → call per-event-type Zustand store actions. `agent:*` → agentStore, `task:*` → taskStore, `chat:*` → chatStore, `project:*` → projectStore, `meeting:*` → meetingStore, `team:*` → teamStore, `budget:*` → budgetStore, `system:*`/`queue:*`/`provider:*` → systemStore
  - [x] On `system:full_refresh`: re-call bootstrap API → re-hydrate all stores
  - [x] Connection status management: `useSystemStore.connectionStatus` ('connected'|'connecting'|'disconnected')
- **Key Specs**:
  - lastSeq: stored in localStorage → gap recovery possible after page refresh
  - Seq gap detection: received seq ≠ last seq + 1 → warning log (auto recovery on reconnect)
- **Verification**: WS connect/reconnect, seq-based event filtering, store auto-update

---

### #52 — Zustand Store Extension (bootstrap hydrate + remaining stores)
- [x] **Status**: done
- **Blocked by**: #51, Phase 1 (#23 agentStore, #24 chatStore)
- **Files**: `packages/client/src/stores/projectStore.ts` (new), `packages/client/src/stores/taskStore.ts` (new), `packages/client/src/stores/meetingStore.ts` (new), `packages/client/src/stores/teamStore.ts` (new), `packages/client/src/stores/budgetStore.ts` (new), `packages/client/src/stores/systemStore.ts` (modify), `packages/client/src/lib/bootstrap.ts` (new)
- **Changes**:
  - [x] `projectStore.ts` — fetchProjects, createProject, setActiveProject, onProjectEvent. `taskStore.ts` — fetchTasks, approveTask, rejectTask, delegateTask, onTaskEvent
  - [x] `meetingStore.ts` — fetchMeetings, startMeeting, cancelMeeting, onMeetingEvent. `teamStore.ts` — fetchTeams, createTeam, onTeamEvent
  - [x] `budgetStore.ts` — fetchBudget, updateBudget, resetBudget, onBudgetEvent. `systemStore.ts` — fetchHealth, fetchQueueStatus, connectionStatus, isMobile (768px matchMedia), onSystemEvent
  - [x] `bootstrap.ts` — On app start: call `GET /api/system/bootstrap` → distribute response data to each store for hydration. Receive incremental updates after WS connect
- **Key Specs**:
  - All stores: one file each under `packages/client/src/stores/`
  - WS event handlers centralized in ws-handler.ts → call each store action
  - Bootstrap then WS connect order: bootstrap complete → WS connect → receive events
- **Verification**: Bootstrap call → store hydrated, WS event → store auto-updated

---

### #53 — Agent Management Dashboard UI
- [x] **Status**: done
- **Blocked by**: #52, #35 (agent API)
- **Files**: `packages/client/src/features/dashboard/AgentDashboard.tsx` (new), `packages/client/src/features/dashboard/AgentCard.tsx` (new)
- **Changes**:
  - [x] `AgentDashboard.tsx` — Agent card grid view. Status filter (all/idle/working/meeting/offline). Agent create button → create modal
  - [x] `AgentCard.tsx` — Agent name, role, status dot (idle=green, working=blue, meeting=orange, offline=gray), current task title, skill summary, task progress bar
  - [x] Agent detail modal — Skill list + proficiency bars, task history, stats (throughput, quality, response time), settings edit (name, personality, model, status toggle)
  - [x] Agent create modal — Name, role selection, personality(textarea), skill selection, LLM model selection, character preview
- **Key Specs**:
  - Status dot: real-time update via `agent:status_changed` WS event
  - Task progress: reflect `task:progress` event
- **Verification**: Agent cards rendered, real-time status updates, create/edit working

---

### #54 — Settings Page UI (Provider/Budget/Pricing)
- [x] **Status**: done
- **Blocked by**: #52, #34 (LLM API), #32 (budget API)
- **Files**: `packages/client/src/features/settings/SettingsPage.tsx` (new), `packages/client/src/features/settings/ProviderSettings.tsx` (new), `packages/client/src/features/settings/BudgetSettings.tsx` (new), `packages/client/src/features/settings/PricingSettings.tsx` (new)
- **Changes**:
  - [x] `ProviderSettings.tsx` — 4 providers (Anthropic/OpenAI/Google/Ollama): connection status badge, masked key, RPM/TPM inputs, [Test] button, [Test All] button. Key change not allowed notice (".env edit then restart server")
  - [x] `BudgetSettings.tsx` — Daily limit($), warning threshold(%), block threshold(%), Allow Over checkbox, reset time, timezone selector. [Save] → PATCH /api/budget
  - [x] `PricingSettings.tsx` — Per-model input/output pricing edit table. [Save Changes] → PATCH /api/llm/pricing/:model
  - [x] Real-time sync: `provider:settings_changed`, `budget:updated` WS events → sync across tabs
- **Key Specs**:
  - Provider test: POST /api/llm/providers/:provider/test → update result badge
  - Budget validation: warning ≤ block (client-side + server-side double validation)
- **Verification**: Provider status display, test working, budget/pricing saved, multi-tab sync

---

### #55 — Project Management UI
- [x] **Status**: done
- **Blocked by**: #52, #42 (project API), #43 (file API)
- **Files**: `packages/client/src/features/projects/ProjectList.tsx` (new), `packages/client/src/features/projects/ProjectDetail.tsx` (new), `packages/client/src/features/projects/PipelineView.tsx` (new), `packages/client/src/features/projects/ProjectCreateModal.tsx` (new)
- **Changes**:
  - [x] `ProjectList.tsx` — Project list (status icon, pipeline step display), status filter, [+ New Project] button, [Open]/[Resume]/[Reactivate] actions
  - [x] `ProjectDetail.tsx` — Tabs: Tasks, Files, Team, Pipeline. Files tab: drag&drop upload, list, download/delete. [Edit]/[Delete] buttons
  - [x] `PipelineView.tsx` — 9-step visualization (✅ completed, 🔵 current, ⬜ pending). APPROVAL_GATE step: [Approve]/[Revision] buttons + feedback input
  - [x] `ProjectCreateModal.tsx` — Name, description, team selection (optional), file upload (optional)
- **Key Specs**:
  - Pipeline approve/revision → PATCH /api/projects/:id
  - Project status change real-time (`project:updated`, `project:pipeline_changed` WS)
- **Verification**: Project list/create/detail, pipeline visualization, file upload

---

### #56 — Task Dashboard UI
- [x] **Status**: done
- **Blocked by**: #52, #45 (task API)
- **Files**: `packages/client/src/features/tasks/TaskDashboard.tsx` (new), `packages/client/src/features/tasks/TaskCard.tsx` (new), `packages/client/src/features/tasks/TaskTimeline.tsx` (new)
- **Changes**:
  - [x] `TaskDashboard.tsx` — Task list by project, status filter (all/pending/in_progress/completed/failed), sort (priority, created date)
  - [x] `TaskCard.tsx` — Task title, status badge, assigned agent, progress bar, priority indicator. Click → detail panel
  - [x] `TaskTimeline.tsx` — task_events-based timeline: created → assigned → in_progress → review → completed/failed. Each event shows time, agent, description
  - [x] Task detail panel — View result, [Approve 👍]/[Reject 👎] buttons, [Delegate] button (select target agent), subtask tree display
- **Key Specs**:
  - Progress bar: real-time update via task:progress WS event
  - approve/reject/delegate → call respective API
- **Verification**: Task list/detail, real-time progress, feedback buttons working

---

### #57 — Agent Status ↔ 2D Canvas Real-time Sync
- [x] **Status**: done
- **Blocked by**: #51 (WS client), Phase 1 (#22 character rendering, #23 OfficeBridge)
- **Files**: `packages/client/src/features/office/engine/OfficeBridge.ts` (modify), `packages/client/src/features/office/engine/MeetingAnimation.ts` (new)
- **Changes**:
  - [x] OfficeBridge extension — WS event → canvas reaction mapping: `agent:status_changed(→working)` → typing animation, `(→idle)` → return to idle, `(→offline)` → translucent, `(→meeting)` → move to meeting room
  - [x] `meeting:started` → participant characters move to meeting room via BFS path. `meeting:ended` → return to own desks
  - [x] `task:progress` → show progress in agent speech bubble (100ms debounce)
  - [x] `agent:level_up` → celebration particle effect. `chat:agent_typing` → "..." speech bubble
  - [x] Seq-based stale event ignore + requestAnimationFrame batch updates
- **Key Specs**:
  - Canvas-only transition states (not saved to DB): thinking("..."), done(effect→1~2s→idle), error(red exclamation→3s→return)
  - Bridge: track lastSeq per agent, batch update within RAF for inter-frame consistency
- **Verification**: WS event → canvas animation auto-applied, meeting room move, progress speech bubble

---

### #58 — Notification & Toast System
- [x] **Status**: done
- **Blocked by**: #51, #52
- **Files**: `packages/client/src/features/notifications/ToastContainer.tsx` (new), `packages/client/src/features/notifications/Banner.tsx` (new), `packages/client/src/stores/notificationStore.ts` (new)
- **Changes**:
  - [x] `ToastContainer.tsx` — Bottom-right stack (max 5), auto-dismiss after 5s, manual close. Level-based styles: success(green), error(red), warning(yellow), info(blue)
  - [x] `Banner.tsx` — Fixed top banner (show 1 at a time, priority: error > warning > info). Auto-dismiss on status recovery
  - [x] Event → notification mapping: task:completed → toast(success), task:failed → toast(error), budget:warning → toast+banner, budget:exceeded → toast+banner, agent:level_up → toast(success), WS disconnect → banner(warning), server offline → banner(error)
  - [x] `notificationStore.ts` — Notification history management (for dashboard Alerts tab), `{ id, level, title, message, timestamp, dismissed, source }`
- **Key Specs**:
  - Banner: WS reconnecting → "Server connection lost. Reconnecting...", internet down → "Only Ollama(local) available"
  - budget:warning → "80% of today's budget used" + remaining budget, budget:exceeded → "Daily budget exceeded, only user direct requests allowed"
- **Verification**: Toast display/auto-dismiss, banner persist/auto-dismiss, per-event notification mapping

---

## Testing

### #59 — Phase 2 Unit Tests (Minimum 80% Coverage)
- [x] **Status**: done
- **Blocked by**: #26~#50 (server implementation)
- **Files**: `packages/server/tests/unit/` (new)
- **Changes**:
  - [x] LLM queuing — priority queue order, preemption behavior (priority 1↔4), DLQ move conditions (>3 retries)
  - [x] Retry — exponential backoff intervals (5s→15s→45s), retryable/non-retryable error classification (429 vs 400), max-turns reached handling
  - [x] Budget — Redis pre-debit atomicity, warning/block thresholds (80%/100%), budget reset, TOCTOU prevention
  - [x] Agent matcher — scoring formula (`skill×0.5 + workload×0.3 + availability×0.2`), tie-breaking (skill→created_at), availability filter (exclude meeting/offline)
  - [x] Task state transitions — allowed/forbidden transition matrix, transaction atomicity, subtask depth limit (0~3)
- **Key Specs**:
  - Deadlock detection: DFS cycle detection, MAX_DEPTH=10/TIMEOUT=5000ms boundary values, failed dependency detection
  - Skill growth: proficiency calculation (event-based), level-up conditions, floor() boundary values
  - Secretary routing: confidence branching (≥0.9, 0.7~0.9, 0.5~0.7, <0.5), Zod validation fail → keyword fallback
  - Project state transitions: allowed/forbidden matrix, paused behavior (task hold, agent idle)
- **Verification**: `npm run test` 80%+ coverage, all boundary value tests pass

---

### #60 — Phase 2 Integration Tests (API + DB)
- [x] **Status**: done
- **Blocked by**: #59
- **Files**: `packages/server/tests/integration/` (new)
- **Changes**:
  - [x] API endpoints (Fastify inject) — auth (login/verify), agents CRUD, projects CRUD, tasks CRUD, chat send/history/search, budget GET/PATCH, system health/bootstrap
  - [x] DB queries (Drizzle) — agent create + seat assign, task assignment atomicity (SELECT FOR UPDATE), project soft delete/restore, task_events cascade, cursor-based pagination
  - [x] End-to-End flow — login → create agent → create project → send chat message → Secretary routing → agent assigned → task completed → verify result
  - [ ] WebSocket integration — connect + receive event + seq gap recovery + full_refresh
- **Key Specs**:
  - Each test: DB transaction rollback pattern (isolation)
  - Fixture creation functions: createTestAgent, createTestProject, createTestTask, etc.
  - LLM calls: mocked (fixed responses without actual API calls)
- **Verification**: All API endpoints respond correctly, DB consistency, E2E flow passes
