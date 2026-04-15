# Phase 2 Implementation Prompt Guide

> Run `/clear` between rounds, then paste the corresponding prompt
> All runtime commands (npm install, build, test, etc.) must run inside Docker containers
> Phase 1 (#1~#25) must be fully completed

---

## Round 1 — #26, #27, #29 (Auth + API Format + BullMQ)

```
Implement #26, #27, #29 from @docs/TODO-phase2.md in order.

Phase 1 completed state:
- Monorepo: packages/server, client, shared structure, npm workspaces
- Docker: docker-compose.yml (postgres:17, redis:8, litellm), redis.conf, litellm_config.yaml
- Fastify server: app.ts (factory), server.ts (entry point), ecosystem.config.cjs (PM2)
- DB: schema.ts (16 tables), db/index.ts (Drizzle connection), drizzle.config.ts, seed.ts
- Shared: packages/shared/src/types.ts, constants.ts
- Env vars: .env.example, packages/server/src/lib/env.ts (Zod validation)
- Client: Vite+React+Tailwind+Zustand, PixiJS canvas, SPA 3-panel, login UI, chat UI
- Tests: vitest.config.ts, playwright.config.ts, test utilities

Read these files first:
- packages/server/src/app.ts (Fastify factory — plugin registration point)
- packages/server/src/lib/env.ts (env vars — JWT_SECRET, ACCESS_CODE, REDIS_URL, etc.)
- packages/server/package.json (check dependencies)
- docker-compose.yml (Redis connection info)

Order:
1. #26 Auth system — plugins/auth.ts (@fastify/jwt registration, authenticate decorator), routes/auth.ts (POST login/verify), services/auth.ts
2. #27 API response format — plugins/response.ts (standard wrapper), lib/errors.ts (AppError class + error code constants), plugins/rate-limit.ts (@fastify/rate-limit Redis-based), @fastify/cors, @fastify/compress
3. #29 BullMQ queue infra — queues/index.ts (6 queues: llm-tasks, dlq:llm-tasks, dev-tasks, dev-results, meeting-scheduler, cleanup), queues/llm-worker.ts (Worker basic, concurrency=5, priority preemption), queues/cleanup-worker.ts

Rules:
- All 3 depend only on Phase 1, independent of each other so order is flexible
- #26's authenticate decorator will be used by all protected routes going forward
- #27's AppError + error codes will be referenced by all services going forward
- Verify each item's Verification criteria before moving on
- Runtime commands like npm install must run inside Docker only
- File creation/modification only on local
```

---

## Round 2 — #28, #50 (WebSocket Server + System Status API)

```
Implement #28, #50 from @docs/TODO-phase2.md.

Previous round (#26, #27, #29) completed state:
- Auth: plugins/auth.ts (@fastify/jwt, authenticate decorator), routes/auth.ts (login/verify), services/auth.ts
- API format: plugins/response.ts (standard wrapper), lib/errors.ts (AppError + error code constants), plugins/rate-limit.ts, @fastify/cors, @fastify/compress
- BullMQ: queues/index.ts (6 queues), queues/llm-worker.ts (Worker basic, priority preemption), queues/cleanup-worker.ts

Read these files first:
- packages/server/src/app.ts (plugin registration structure)
- packages/server/src/plugins/auth.ts (JWT auth — for WS connection query param verification)
- packages/server/src/queues/index.ts (queue structure — BullMQ repeat job registration)
- packages/server/src/lib/errors.ts (error codes)
- packages/shared/src/types.ts (WsEvent<T> type)

Order:
1. #28 WebSocket server — ws/server.ts (@fastify/websocket, JWT query param verification, heartbeat 30s ping/3 missed → close), ws/event-emitter.ts (broadcastEvent: Redis INCR ws:seq → WsEvent wrap → send + RPUSH ws:event_buffer), ws/event-buffer.ts (reconnect gap recovery: lastSeq LRANGE, >1000 items → system:full_refresh, LTRIM every 10min)
2. #50 System status API — routes/system.ts (GET /api/system/health PG+Redis 30s cache, GET /api/system/queue BullMQ status, GET/POST/DELETE DLQ management, POST cache/invalidate)

Rules:
- #28's broadcastEvent is the core function for all WS event publishing going forward
- #50's health requires no auth (exclude auth middleware)
- Verify each item's Verification criteria before moving on
- Runtime commands must run inside Docker only
```

---

## Round 3 — #31, #34 (Budget Control Service + LLM Config API)

```
Implement #31, #34 from @docs/TODO-phase2.md.

Previous round completed state:
- Auth + API format + BullMQ (#26, #27, #29) complete
- WebSocket: ws/server.ts, ws/event-emitter.ts (broadcastEvent), ws/event-buffer.ts (gap recovery)
- System: routes/system.ts (health, queue, DLQ management)

Read these files first:
- packages/server/src/db/schema.ts (budget_settings, provider_settings, model_pricing table structures)
- packages/server/src/queues/index.ts (BullMQ — budget reset repeat job registration)
- packages/server/src/ws/event-emitter.ts (broadcastEvent signature)
- packages/server/src/lib/env.ts (LITELLM_PROXY_URL, provider key env vars)
- packages/server/src/lib/errors.ts (error codes — BUDGET_EXCEEDED etc.)

Order:
1. #31 Budget control service — services/budget.ts: checkBudget (Redis INCRBYFLOAT pre-debit → rollback DECRBYFLOAT on exceed), warning 80%/block 100% thresholds + WS events, budget reset (BullMQ repeat job per-minute check), recordActualCost (difference correction)
2. #34 LLM config API — routes/llm.ts + services/provider.ts: GET /api/llm/providers (key masking sk-ant-...****), POST test (lightweight ping), GET usage (daily_usage_summary), PATCH settings, GET/PATCH pricing

Rules:
- #31 Redis key: budget:daily:{YYYY-MM-DD} (TTL 48h), TOCTOU prevention pre-debit pattern
- #34 API keys managed in .env only — not changeable from settings page
- Runtime commands must run inside Docker only
```

---

## Round 4 — #30, #32, #33 (Bootstrap + Budget API + LLM Call)

```
Implement #30, #32, #33 from @docs/TODO-phase2.md.

Previous round completed state:
- Server infra: auth, API format, WebSocket, BullMQ, system status API complete (#26~#29, #50)
- Budget control: services/budget.ts (checkBudget pre-debit, recordActualCost, thresholds, reset)
- LLM config: routes/llm.ts, services/provider.ts (provider list/test/usage/pricing)

Read these files first:
- packages/server/src/services/budget.ts (checkBudget, recordActualCost signatures)
- packages/server/src/routes/llm.ts (existing LLM route structure)
- packages/server/src/ws/event-emitter.ts (broadcastEvent)
- packages/server/src/db/schema.ts (llm_call_logs, daily_usage_summary, model_pricing tables)
- packages/server/src/plugins/response.ts (standard response wrapper usage)

Order:
1. #30 Bootstrap API — add to routes/system.ts: GET /api/system/bootstrap (agents[], projects[], teams[], activeProject, activeMeetings[], budget{}, providers[], queue{}, officeLayout{} bulk return), gzip compression, warn if >1MB
2. #32 Budget API — routes/budget.ts: GET /api/budget (settings+today's usage), PATCH /api/budget (Zod: warning≤block cross-validation), POST /api/budget/reset, GET /api/budget/report?period=day|week|month
3. #33 LLM call service — services/llm.ts (callLlm: OpenAI SDK + LiteLLM baseURL, checkBudget→call→llm_call_logs+recordActualCost), retry (429/5xx: 2 attempts backoff 1s→4s, 400/401/403: fail immediately), per-model timeout, services/llm-stream.ts (stream:true → chat:agent_typing WS chunks)

Rules:
- #30 purpose: reduce N individual API calls → 1 call, keyMasked: sk-ant-...****
- #33 cost calculation: (tokens_input × input_cost / 1M) + (tokens_output × output_cost / 1M)
- #33 budget blocked → BUDGET_EXCEEDED (402) response
- Runtime commands must run inside Docker only
```

---

## Round 5 — #35, #39, #42 (Agent/Chat/Project CRUD)

```
Implement #35, #39, #42 from @docs/TODO-phase2.md.

Previous round completed state:
- Full server infra: auth, API format, WebSocket, BullMQ, Bootstrap, system status (#26~#30, #50)
- Budget: services/budget.ts + routes/budget.ts (control + API) (#31, #32)
- LLM: services/llm.ts (callLlm), services/llm-stream.ts, routes/llm.ts + services/provider.ts (#33, #34)

Read these files first:
- packages/server/src/db/schema.ts (agents, skills, chat_messages, projects tables)
- packages/server/src/plugins/auth.ts (authenticate decorator)
- packages/server/src/plugins/response.ts (standard response wrapper)
- packages/server/src/lib/errors.ts (error codes: AGENT_NOT_FOUND, PROJECT_NOT_FOUND, etc.)
- packages/server/src/ws/event-emitter.ts (broadcastEvent)

Order:
1. #35 Agent CRUD — routes/agents.ts + services/agent.ts: POST (auto seat assignment, Secretary duplicate block), GET (with skills/current task, ?status=&role=), PATCH (only idle↔offline manual, working/meeting/learning system-only), DELETE (is_deleting→wait for tasks→cascade), GET stats/history
2. #39 Chat API — routes/chat.ts + services/chat.ts: POST send (channel general/direct, 10000 chars), GET history (cursor UUID pagination), GET search (pg_trgm ILIKE), DELETE (sender_type=user → soft replace), DELETE all (confirm=true)
3. #42 Project CRUD — routes/projects.ts + services/project.ts: POST (status=planning), GET (deleted_at IS NULL, team/task summary), PATCH (name/description/status/pipeline, restore), DELETE (soft delete)

Rules:
- All 3 are independent CRUDs — can be implemented without cross-references
- Each creates routes/*.ts + services/*.ts (2 files each)
- All use authenticate + standard response wrapper + broadcastEvent pattern
- Runtime commands must run inside Docker only
```

---

## Round 6 — #36, #38, #43 (Prompts + Matcher + Project Files)

```
Implement #36, #38, #43 from @docs/TODO-phase2.md.

Previous round completed state:
- Agents: routes/agents.ts + services/agent.ts (CRUD, seat assignment, Secretary duplicate block, stats/history)
- Chat: routes/chat.ts + services/chat.ts (send, cursor UUID pagination, pg_trgm search, delete)
- Projects: routes/projects.ts + services/project.ts (CRUD, soft delete, pipeline)

Read these files first:
- packages/server/src/services/agent.ts (agent query interface)
- packages/server/src/db/schema.ts (skills, project_files tables)
- packages/server/src/services/llm.ts (callLlm signature — token budget reference for prompt builder)
- packages/server/src/routes/projects.ts (existing project routes — file API addition point)

Order:
1. #36 Agent personality prompts — config/agent-prompts.ts (7 role Layer 1: Secretary/Developer/Designer/Planner/Reviewer/Researcher/Custom), services/prompt-builder.ts (buildSystemPrompt: Layer1+Layer2 personality+Layer3 skill level, token budget 5%+5%+5%+15%+20%+30%+20%)
2. #38 Agent matcher — services/agent-matcher.ts: matchAgent(role, projectId?) → exclude meeting/offline, weighted sum skill×0.5+workload×0.3+availability×0.2, tie-break (skill→creation date), SELECT FOR UPDATE SKIP LOCKED atomic assignment
3. #43 Project files API — routes/project-files.ts + services/file.ts: POST multipart 50MB (UUID filename, MIME+Magic byte validation, executable block), GET list, GET download, DELETE, PDF text extraction (pdf-parse, 50000 chars)

Rules:
- #36 adaptive window: Haiku 50msg, Ollama 20msg, Gemini Flash 100msg
- #38 availability: idle=1.0, working=0.5, meeting/offline=excluded
- #43 allowed MIME: text/*, image/png|jpeg|gif|webp, application/pdf|zip|json
- Runtime commands must run inside Docker only
```

---

## Round 7 — #37, #44, #45 (Secretary Routing + Project Status + Task CRUD)

```
Implement #37, #44, #45 from @docs/TODO-phase2.md.

Previous round completed state:
- Prompts: config/agent-prompts.ts (7 role Layer 1) + services/prompt-builder.ts (3-layer, token budget)
- Matcher: services/agent-matcher.ts (weighted scoring, SELECT FOR UPDATE SKIP LOCKED)
- Project files: routes/project-files.ts + services/file.ts (upload/download/delete, PDF extraction)

Read these files first:
- packages/server/src/services/llm.ts (callLlm — Secretary Haiku call)
- packages/server/src/services/agent.ts (agent query — list+status+skills)
- packages/server/src/services/agent-matcher.ts (matchAgent signature)
- packages/server/src/services/project.ts (project service — status transition point)
- packages/server/src/db/schema.ts (tasks, task_dependencies, task_events tables)
- packages/server/src/lib/errors.ts (TASK_STATE_INVALID etc.)

Order:
1. #37 Secretary agent routing — services/secretary-router.ts: Secretary Haiku LLM call → { targetAgentId, confidence, reasoning } Zod validation, confidence branching (≥0.9 immediate, 0.7~0.9 confirm+30s timeout, 0.5~0.7 delegate to matcher, <0.5 manual assignment), Zod failure → keyword fallback (code→Developer etc.), Secretary offline → cache+fallback
2. #44 Project status transitions — services/project-lifecycle.ts: transition matrix (planning→active requires team, paused behavior: tasks pending+agents idle+chat blocked, resume: tasks resume+meetings restore, completed→active: pipeline reset)
3. #45 Task CRUD API — routes/tasks.ts + services/task.ts: POST (subtask depth max 3, task_events created), GET (offset pagination 20/100), PATCH (status/agent), DELETE (cascade), GET events timeline

Rules:
- #37 Secretary 3 consecutive failures → auto offline transition, routing cache Redis TTL 24h
- #44 soft-deleted projects: status transitions blocked
- #45 priority default 3, complexity default 'simple', createdBy: 'user'|'agent'
- Runtime commands must run inside Docker only
```

---

## Round 8 — #46, #47, #49 (Task State Machine + Cycle Detection + Feedback)

```
Implement #46, #47, #49 from @docs/TODO-phase2.md.

Previous round completed state:
- Secretary routing: services/secretary-router.ts (confidence branching, keyword fallback, offline handling)
- Project status: services/project-lifecycle.ts (transition matrix, paused/resume)
- Tasks: routes/tasks.ts + services/task.ts (CRUD, subtask depth 3, task_events)

Read these files first:
- packages/server/src/services/task.ts (task service interface)
- packages/server/src/routes/tasks.ts (existing routes — feedback endpoint addition point)
- packages/server/src/db/schema.ts (tasks, task_dependencies, task_events tables)
- packages/server/src/ws/event-emitter.ts (broadcastEvent)
- packages/server/src/services/agent.ts (agent status change — sync)

Order:
1. #46 Task state machine — services/task-state-machine.ts: transition matrix (pending→assigned→in_progress→review→completed, failed→pending required, completed final no revert), SELECT FOR UPDATE SKIP LOCKED atomic assignment, agent status sync (assigned→working, completed/failed→idle), single DB transaction
2. #47 Task dependency cycle detection — services/dependency-checker.ts: detectCycle DFS (visited Set + stack, MAX_DEPTH=10, TIMEOUT=5000ms, parentTaskId + task_dependencies both ways), cycle → 422 + path, timeout → reject, dependency target failed → warning
3. #49 Task feedback API — add to routes/tasks.ts: POST approve (task_events approved + skill event), POST reject ({ feedback } → task_events rejected), POST delegate ({ toAgentId } → release existing→idle, error_count 0 reset, new assignment→assigned, event order: delegated→status_changed→assigned)

Rules:
- #46 and #49 both modify routes/tasks.ts so complete #46 first then #49
- #46 transaction: task status + agent status + event record = single DB transaction
- #47 called on both subtask creation + dependsOn setup
- Runtime commands must run inside Docker only
```

---

## Round 9 — #40, #41, #48 (Auto-Routing Flow + Streaming + Task Execution)

```
Implement #40, #41, #48 from @docs/TODO-phase2.md.

Previous round completed state:
- Task state: services/task-state-machine.ts (transition matrix, atomic assignment, agent sync)
- Cycle detection: services/dependency-checker.ts (DFS, MAX_DEPTH=10)
- Feedback: routes/tasks.ts with approve/reject/delegate added, task_events recorded

Read these files first:
- packages/server/src/services/secretary-router.ts (secretary routing — confidence branching)
- packages/server/src/services/agent-matcher.ts (matcher — scoring)
- packages/server/src/services/chat.ts (chat service — message storage)
- packages/server/src/services/llm.ts (callLlm signature)
- packages/server/src/services/llm-stream.ts (existing streaming basic structure)
- packages/server/src/services/prompt-builder.ts (buildSystemPrompt)
- packages/server/src/services/task-state-machine.ts (state transitions)
- packages/server/src/queues/llm-worker.ts (Worker basic structure)

Order:
1. #40 Auto-routing chat flow — services/chat-flow.ts: Auto-Route (message→Secretary→confidence branching→agent assignment→buildSystemPrompt+conversation history 50+files→callLlm→save response+WS), Direct Chat (targetAgentId→direct LLM), agent status idle→working→idle + WS events
2. #41 Chat streaming pipeline — services/llm-stream.ts extension: stream:true → chat:agent_typing WS chunks ({projectId, agentId, isTyping, chunk}), start(isTyping:true)→middle(chunk append)→end(isTyping:false + chat:new_message), 30s stall timeout
3. #48 Task execution engine — services/task-executor.ts + queues/llm-worker.ts extension: executeTask (prompt build→LLM→result parse→result JSONB+task_events), BullMQ Worker (queue→budget→LLM→save, 3+ failures→DLQ+task:escalated), progress (subtask>agent report>step fallback)

Rules:
- #40 is Phase 2's core end-to-end flow — connection point for all services
- #41 streaming ON for chat responses only, OFF for background tasks/meetings
- #48 TaskResult: { summary, artifacts?, metadata? }, >50000 chars → WS sends summary only
- #40→#41 order (streaming extends the completed flow)
- Runtime commands must run inside Docker only
```

---

## Round 10 — #51, #57 (WS Client + Canvas Sync)

```
Implement #51, #57 from @docs/TODO-phase2.md.

Previous round completed state:
- Full server complete (#26~#50): auth, API format, WebSocket, BullMQ, Bootstrap, budget (control+API), LLM (call+config), agent/chat/project CRUD, prompts, matcher, project files, secretary routing, project status transitions, tasks (CRUD+state machine+cycle detection+feedback), auto-routing flow, streaming, task execution engine, system status API

Read these files first:
- packages/client/src/stores/authStore.ts (JWT token management)
- packages/client/src/features/office/engine/OfficeBridge.ts (Phase 1 basic structure)
- packages/client/src/features/office/engine/ (full directory structure)
- packages/shared/src/types.ts (WsEvent<T>, AgentStatus, etc.)
- packages/shared/src/constants.ts (WS_EVENTS)

Order:
1. #51 WebSocket client — lib/ws-client.ts (ws://host/ws?token=JWT&lastSeq=N, auto reconnect exponential backoff 1s→30s, pong response, lastSeq localStorage), lib/ws-handler.ts (event dispatcher: WsEvent parse→seq validation→agent:*→agentStore, task:*→taskStore, chat:*→chatStore, etc., system:full_refresh→re-call bootstrap)
2. #57 Canvas sync — OfficeBridge.ts extension (WS→canvas: working→typing, idle→return, offline→translucent, meeting→move to meeting room), MeetingAnimation.ts (meeting:started→BFS move to meeting room, meeting:ended→return to desk), task:progress→speech bubble 100ms debounce, chat:agent_typing→"..." bubble, RAF batch updates

Rules:
- #51→#57 order (#57 depends on WS event receiving)
- #51 seq gap detection: received seq ≠ last+1 → warning log
- #57 canvas-only transition states (not saved to DB): thinking("..."), done(effect→1~2s), error(red exclamation→3s)
- Runtime commands must run inside Docker only
```

---

## Round 11 — #52, #58 (Store Extensions + Notifications)

```
Implement #52, #58 from @docs/TODO-phase2.md.

Previous round completed state:
- WS client: lib/ws-client.ts (connect/reconnect/pong/lastSeq), lib/ws-handler.ts (event→store dispatch)
- Canvas sync: OfficeBridge.ts extension (WS→canvas mapping), MeetingAnimation.ts

Read these files first:
- packages/client/src/stores/ (all existing stores: authStore, agentStore, chatStore, officeStore)
- packages/client/src/lib/ws-handler.ts (event dispatcher structure — store action call points)
- packages/client/src/lib/api.ts (API fetch wrapper)
- packages/shared/src/types.ts (all types)

Order:
1. #52 Zustand store extensions — stores/projectStore.ts (fetchProjects, createProject, setActiveProject, onProjectEvent), stores/taskStore.ts (fetchTasks, approveTask, rejectTask, delegateTask, onTaskEvent), stores/meetingStore.ts, stores/teamStore.ts, stores/budgetStore.ts, stores/systemStore.ts extension (fetchHealth, connectionStatus, isMobile 768px), lib/bootstrap.ts (GET /api/system/bootstrap → hydrate each store, bootstrap→WS order)
2. #58 Notifications & toasts — stores/notificationStore.ts (history management: {id, level, title, message, timestamp, dismissed, source}), features/notifications/ToastContainer.tsx (bottom-right 5 max, 5s auto, success/error/warning/info), features/notifications/Banner.tsx (top fixed 1, error>warning>info), event→notification mapping: task:completed→success, task:failed→error, budget:warning→toast+banner, WS disconnect→banner

Rules:
- #52 all stores: one file each under stores/, unified dispatch in ws-handler.ts
- #52 bootstrap→WS order: WS connects after bootstrap completes
- #58 banner: reconnecting→"Reconnecting...", budget:exceeded→"Daily budget exceeded"
- Runtime commands must run inside Docker only
```

---

## Round 12 — #53, #54 (Agent Dashboard + Settings Page UI)

```
Implement #53, #54 from @docs/TODO-phase2.md.

Previous round completed state:
- Zustand stores: projectStore, taskStore, meetingStore, teamStore, budgetStore, systemStore extended + bootstrap.ts
- Notifications: notificationStore.ts, ToastContainer.tsx, Banner.tsx (event→notification mapping)

Read these files first:
- packages/client/src/stores/agentStore.ts (agent data/actions)
- packages/client/src/stores/budgetStore.ts (budget data/actions)
- packages/client/src/stores/systemStore.ts (provider data)
- packages/client/src/app/MainLayout.tsx (layout structure, dashboard panel position)
- packages/client/src/app/App.tsx (routing — settings page path)
- packages/client/src/lib/api.ts (API fetch wrapper)

Order:
1. #53 Agent management dashboard — features/dashboard/AgentDashboard.tsx (card grid, status filter all/idle/working/meeting/offline, create button), features/dashboard/AgentCard.tsx (name, role, status dot idle=green/working=blue/meeting=orange/offline=gray, current task, skill summary, progress bar), detail modal (skill proficiency bars, history, stats, settings edit), create modal (name, role, personality, skills, model, character preview)
2. #54 Settings page — features/settings/SettingsPage.tsx (tab structure), ProviderSettings.tsx (4 providers: connection badge, masked key, RPM/TPM, Test/Test All buttons), BudgetSettings.tsx (daily limit $, warning/block %, Allow Over, reset time, timezone), PricingSettings.tsx (per-model input/output pricing edit table)

Rules:
- #53 status dots: agent:status_changed WS for real-time updates
- #54 budget validation: warning ≤ block client+server dual validation
- #54 provider test: POST /api/llm/providers/:provider/test → badge update
- Runtime commands must run inside Docker only
```

---

## Round 13 — #55, #56 (Project Management + Task Dashboard UI)

```
Implement #55, #56 from @docs/TODO-phase2.md.

Previous round completed state:
- Dashboard: features/dashboard/AgentDashboard.tsx, AgentCard.tsx (card grid, status dots, modals)
- Settings: features/settings/SettingsPage.tsx, ProviderSettings.tsx, BudgetSettings.tsx, PricingSettings.tsx

Read these files first:
- packages/client/src/stores/projectStore.ts (project data/actions)
- packages/client/src/stores/taskStore.ts (task data/actions: approveTask, rejectTask, delegateTask)
- packages/client/src/lib/api.ts (API wrapper)
- packages/client/src/app/MainLayout.tsx (routing/panel structure)
- packages/client/src/app/App.tsx (routing paths)

Order:
1. #55 Project management UI — features/projects/ProjectList.tsx (list, status icon, pipeline step, filter, Open/Resume/Reactivate), ProjectDetail.tsx (tabs: Tasks/Files/Team/Pipeline, drag&drop upload, Edit/Delete), PipelineView.tsx (9-stage visualization: completed/current/pending, APPROVAL_GATE → Approve/Revision+feedback), ProjectCreateModal.tsx (name, description, team, files)
2. #56 Task dashboard UI — features/tasks/TaskDashboard.tsx (per-project list, status filter, sort), TaskCard.tsx (title, status badge, agent, progress bar, priority), TaskTimeline.tsx (task_events timeline: created→assigned→in_progress→review→completed/failed), detail panel (result, Approve/Reject/Delegate buttons, subtask tree)

Rules:
- #55 pipeline approve/revision → PATCH /api/projects/:id, WS real-time reflect
- #56 progress: task:progress WS real-time, approve/reject/delegate → API calls
- Runtime commands must run inside Docker only
```

---

## Round 14 — #59, #60 (Unit Tests + Integration Tests)

```
Implement #59, #60 from @docs/TODO-phase2.md.

Previous round completed state:
- Full server (#26~#50): auth, API format, WebSocket, BullMQ, Bootstrap, budget, LLM, CRUD (agent/chat/project/task), secretary routing, matcher, prompts, state transitions, cycle detection, auto-routing, streaming, task execution, system status
- Full frontend (#51~#58): WS client, canvas sync, store extensions, notifications, dashboard, settings, project UI, task UI

Read these files first:
- packages/server/src/services/ (all service files — test target identification)
- packages/server/tests/ (existing test structure — Phase 1 utilities)
- vitest.config.ts (test configuration)

Order:
1. #59 Unit tests (80%+ coverage) — packages/server/tests/unit/:
   - LLM queuing: priority queue order, preemption (1↔4), DLQ move (3+ failures)
   - Retry: exponential backoff (5s→15s→45s), retryable/non-retryable errors (429 vs 400)
   - Budget: Redis pre-debit atomicity, thresholds (80%/100%), reset, TOCTOU prevention
   - Agent matcher: scoring (skill×0.5+workload×0.3+availability×0.2), tie-break (skill→creation date), availability filter
   - Task state transitions: allow/deny matrix, transactions, depth limit (0~3)
   - Deadlock detection: DFS cycle, MAX_DEPTH=10/TIMEOUT=5000ms, dependency target failed
   - Secretary routing: confidence branching (≥0.9, 0.7~0.9, 0.5~0.7, <0.5), Zod failure→keyword fallback
   - Project status: allow/deny matrix, paused (tasks held, agents idle)
2. #60 Integration tests — packages/server/tests/integration/:
   - API endpoints (Fastify inject): auth, agents, projects, tasks, chat, budget, system
   - DB queries (Drizzle): seat assignment, SELECT FOR UPDATE atomicity, soft delete, cursor pagination
   - E2E flow: login→agent create→project→chat→Secretary routing→agent assignment→task completion
   - WebSocket: connection+events+seq gap recovery+full_refresh

Rules:
- Complete #59 first then #60 (integration tests build on unit tests)
- LLM calls: mock (no real API calls, fixed responses)
- DB tests: transaction rollback pattern isolation
- Fixtures: createTestAgent, createTestProject, createTestTask, etc.
- Runtime commands must run inside Docker only
```

---

## Checklist

Before moving to next round after completion:

- [ ] Each item's **Verification** criteria passed
- [ ] Newly created files have correct import paths with existing files
- [ ] No TypeScript type errors (`tsc --noEmit`)
- [ ] Run `/clear` then paste next round prompt

## Batch Summary

| Round | Items | Topic | Count |
|-------|-------|-------|-------|
| 1 | #26, #27, #29 | Auth + API Format + BullMQ | 3 |
| 2 | #28, #50 | WebSocket + System Status | 2 |
| 3 | #31, #34 | Budget Control + LLM Config | 2 |
| 4 | #30, #32, #33 | Bootstrap + Budget API + LLM Call | 3 |
| 5 | #35, #39, #42 | Agent/Chat/Project CRUD | 3 |
| 6 | #36, #38, #43 | Prompts + Matcher + Files | 3 |
| 7 | #37, #44, #45 | Secretary Routing + Status + Tasks | 3 |
| 8 | #46, #47, #49 | Task State + Cycle Detection + Feedback | 3 |
| 9 | #40, #41, #48 | Auto-Routing + Streaming + Execution | 3 |
| 10 | #51, #57 | WS Client + Canvas Sync | 2 |
| 11 | #52, #58 | Store Extensions + Notifications | 2 |
| 12 | #53, #54 | Dashboard + Settings UI | 2 |
| 13 | #55, #56 | Project + Task UI | 2 |
| 14 | #59, #60 | Unit + Integration Tests | 2 |
| **Total** | | | **35** |
