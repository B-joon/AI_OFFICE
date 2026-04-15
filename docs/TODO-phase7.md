# Phase 7: Cost Optimization & Operational Stability — TODO

> **Source**: `docs/architecture/09-implementation.md` Phase 7
> **Depends on**: Phase 2 completed (#26~#60), Phase 3 completed (#61~#70)
> **References**: 04-llm-backend.md, 08-operations.md, 05-database.md, 06-api.md, 01-overview.md, 03-agent-system.md

---

## Cost Optimization

### #109 — Haiku Priority Routing + Ollama Expansion (4-Stage Cost Optimization)

- [ ] **Status**: pending
- **Blocked by**: #61 (model router), #62 (Ollama integration)
- **Files**: `packages/server/src/services/model-router.ts` (modify), `packages/server/src/services/cost-optimizer.ts` (new)
- **Changes**:
  - [ ] `cost-optimizer.ts` — Cost optimization policy service. 4-stage strategy: ① Prompt caching (90% discount on stable context, implemented in Phase 3 #63 → add stats only), ② Haiku priority routing (Haiku for 80% of tasks), ③ Ollama expansion (simple formatting/conversion + local processing during idle), ④ Block LLM calls during idle time
  - [ ] Haiku priority routing — modify `selectModel()` in model-router.ts: task types `chat_routing`, `intent_classification`, `code_review`, `simple_code_gen` → force Haiku. Default to Haiku when no complex flag, promote to Sonnet or higher only when complex
  - [ ] Ollama expansion — add `simple_chat` (expected response < 50 chars) to existing `task.type === 'formatting' | 'conversion' | 'translation'`. When Ollama available, prefer over Haiku
  - [ ] Idle-time LLM call blocking — in `llm-worker.ts`, check agent status before processing: `agent.status === 'idle'` + priority 4 (background) → block + emit `budget:idle_blocked` event. Always allow user direct requests (priority 1) and in-progress tasks (priority 2,3)
  - [ ] `getCostOptimizationStats()` — return caching savings, Haiku usage ratio, Ollama usage ratio, idle block count (for cost dashboard)
- **Key Specs**:
  - Target: ~$465/month before optimization → ~$140-200/month after
  - Pricing: Haiku $0.80/$4/M, Sonnet $3/$15/M, Opus $15/$75/M, Ollama $0
  - Cost routing table: chat routing ~$0.005, code review ~$0.01, simple code ~$0.02, medium coding ~$0.25, complex architecture ~$1.50, large file ~$0.05, simple conversion $0
- **Verification**: Haiku usage ratio 80%+, idle blocking behavior, Ollama switching, monthly cost reduction confirmed

---

## Cost Dashboard & Reports

### #110 — Cost Dashboard (Per-Agent / Per-Model Cost Analysis)

- [ ] **Status**: pending
- **Blocked by**: #32 (budget API), #52 (basic dashboard UI)
- **Files**: `packages/client/src/features/dashboard/CostDashboard.tsx` (new), `packages/client/src/features/dashboard/CostChart.tsx` (new), `packages/client/src/features/dashboard/CostBreakdown.tsx` (new)
- **Changes**:
  - [ ] `CostDashboard.tsx` — cost management main view. Tabs: Overview (daily/weekly/monthly summary), By Agent (per-agent cost), By Model (per-model cost), Alerts (budget warning history). Call `GET /api/budget/report?period=day|week|month`
  - [ ] `CostChart.tsx` — daily cost trend line chart (last 30 days). Color-coded by model. Based on `daily_usage_summary` data. Use lightweight chart library (recharts or lightweight-charts)
  - [ ] `CostBreakdown.tsx` — per-agent cost table: agent name, call count, input/output tokens, total cost, avg latency. Per-model cost pie chart: Haiku/Sonnet/Opus/GPT/Gemini/Ollama ratio. Sortable/filterable
  - [ ] Real-time updates — refresh today's usage via `budget:updated`, `budget:warning`, `budget:exceeded` WS events
- **Key Specs**:
  - API: `GET /api/budget/report?period=day|week|month` → `{ period, data: [{ date, model, provider, totalCalls, tokensInput, tokensOutput, costUsd, avgLatencyMs, errorCount }], summary: { totalCost, avgDailyCost, topModel, topAgent } }`
  - Response combines `daily_usage_summary` + recent 10 days of `llm_call_logs`
- **Verification**: day/week/month cost query, per-agent/model aggregation, chart rendering, real-time reflection

### #111 — Monthly Cost Report Generation Service

- [ ] **Status**: pending
- **Blocked by**: #32 (budget API), #109 (cost optimization)
- **Files**: `packages/server/src/services/cost-report.ts` (new), `packages/server/src/routes/budget.ts` (modify)
- **Changes**:
  - [ ] `cost-report.ts` — monthly report generation service. `generateMonthlyReport(year, month)` → aggregate `daily_usage_summary`: total cost, daily average, per-model distribution, top 5 agents, MoM change rate, cost optimization savings (caching/Haiku/Ollama/idle-block per item)
  - [ ] `budget.ts` route extension — add `monthlyReport` field to `GET /api/budget/report?period=month&year=2026&month=3` response: `{ ..., monthlyReport: { totalCost, avgDaily, byModel[], byAgent[], vsLastMonth, optimization: { caching, haiku, ollama, idleBlock } } }`
  - [ ] Include performance analysis — task success rate (completed/total), avg latency per model, error rate (error_count/total_calls). Use `daily_usage_summary.error_count`, `avg_latency_ms`
- **Key Specs**:
  - MoM comparison: `(thisMonth - lastMonth) / lastMonth * 100` (%)
  - `daily_usage_summary` retained for 90 days → supports up to 3 months of reports
- **Verification**: monthly report generation, MoM calculation, per-optimization-item savings figures

---

## Performance Analysis

### #112 — Task Success/Failure Analysis + Model Performance Comparison

- [ ] **Status**: pending
- **Blocked by**: #32 (budget API), #33 (LLM service)
- **Files**: `packages/server/src/services/performance-analytics.ts` (new), `packages/server/src/routes/analytics.ts` (new), `packages/client/src/features/dashboard/PerformanceView.tsx` (new)
- **Changes**:
  - [ ] `performance-analytics.ts` — task analysis service: `getTaskAnalytics(period)` → aggregate `tasks` table (completed/failed/partial ratios, avg duration). `getModelComparison()` → per-model success rate, avg latency, avg cost, error rate comparison table. Based on `llm_call_logs` + `daily_usage_summary`
  - [ ] `analytics.ts` — `GET /api/analytics/tasks?period=week|month` (task analysis), `GET /api/analytics/models` (model performance comparison). JWT auth required
  - [ ] `PerformanceView.tsx` — performance tab in dashboard: task success/failure ratio donut chart, per-model performance comparison bar chart (latency/cost/success rate), agent performance ranking (AgentStats based: taskThroughput, qualityScore, avgResponseTime, errorRate)
- **Key Specs**:
  - AgentStats: `taskThroughput` (completed in last 7 days), `qualityScore` (approval ratio), `avgResponseTime` (avg seconds from assignment to start), `errorRate` (failure ratio)
  - Model comparison columns: model, totalCalls, successRate, avgLatencyMs, avgCostPerCall, errorRate
- **Verification**: task analysis accuracy, model comparison data validation, chart rendering

---

## Batch Jobs (Cleanup Queue)

### #113 — llm_call_logs Auto-Delete + daily_usage_summary Aggregation

- [ ] **Status**: pending
- **Blocked by**: #29 (BullMQ queue — cleanup queue skeleton), Phase 1 (#12 llm_call_logs table)
- **Files**: `packages/server/src/queues/cleanup-worker.ts` (modify), `packages/server/src/services/usage-aggregator.ts` (new)
- **Changes**:
  - [ ] `usage-aggregator.ts` — daily aggregation service before deletion. `aggregateAndPurge(retentionDays=10)`: ① query date range for deletion targets (older than 10 days), ② aggregate target period `llm_call_logs` by (date, agent_id, model, provider, scope) → `INSERT ... ON CONFLICT (date, agent_id, model, scope) DO UPDATE` into `daily_usage_summary` (idempotent), ③ also create total summary row (agent_id=NULL), ④ verify aggregation then `DELETE FROM llm_call_logs WHERE created_at < NOW() - INTERVAL '10 days'`, ⑤ run `VACUUM ANALYZE llm_call_logs` after bulk DELETE
  - [ ] `cleanup-worker.ts` extension — BullMQ repeat job: cron `0 3 * * *` (daily 03:00, per `budget_settings.timezone`). Call `aggregateAndPurge()`. Log results via Pino: `{ deletedRows, aggregatedRows, duration }`
  - [ ] `daily_usage_summary` self-cleanup — delete rows older than 90 days: `DELETE FROM daily_usage_summary WHERE date < CURRENT_DATE - 90`
- **Key Specs**:
  - SQL: `INSERT INTO daily_usage_summary (date, agent_id, model, provider, scope, total_calls, tokens_input, tokens_output, cost_usd, avg_latency_ms, error_count) SELECT DATE(created_at), agent_id, model, provider, scope, COUNT(*), SUM(tokens_input), SUM(tokens_output), SUM(cost_usd), AVG(latency_ms), COUNT(*) FILTER (WHERE status_code >= 400) FROM llm_call_logs WHERE created_at < NOW() - INTERVAL '10 days' GROUP BY DATE(created_at), agent_id, model, provider, scope`
  - Transaction: run aggregation INSERT + DELETE in a single transaction (aggregation failure → no deletion)
- **Verification**: logs older than 10 days deleted, `daily_usage_summary` accurate, VACUUM executed, summary rows older than 90 days deleted

### #114 — task_events Archiving + Soft-Delete 30-Day Hard Delete

- [ ] **Status**: pending
- **Blocked by**: #29 (BullMQ queue), Phase 1 (#10 tasks/task_events tables)
- **Files**: `packages/server/src/queues/cleanup-worker.ts` (modify), `packages/server/src/services/archive-service.ts` (new)
- **Changes**:
  - [ ] `archive-service.ts` — archiving service. `archiveTaskEvents()`: apply retention period by type then delete — ① delete events from completed projects (project.status=completed) older than 30 days, ② delete `progress` type events older than 7 days, ③ delete `status_changed` type events older than 90 days. Before deletion, export to JSON file for projects with `archiveEvents: true` (UPLOAD_DIR/archives/). Exclude `manual_step_verified` and `error` types from deletion (audit records)
  - [ ] `hardDeleteProjects()` — permanently delete soft-deleted projects older than 30 days: ① query targets `WHERE deleted_at IS NOT NULL AND deleted_at < NOW() - INTERVAL '30 days'`, ② within transaction: delete physical files from UPLOAD_DIR for `project_files` + `DELETE FROM projects WHERE id = :id` (CASCADE: tasks, task_events, task_dependencies, chat_messages, teams, meetings, meeting_participants, meeting_transcripts, project_files), ③ run VACUUM ANALYZE after completion
  - [ ] `cleanup-worker.ts` — cron `30 3 * * *` (03:30) `archiveTaskEvents()`, cron `0 4 * * *` (04:00) `hardDeleteProjects()`
- **Key Specs**:
  - `agents` table is NOT a CASCADE target (independent lifecycle from projects)
  - `llm_call_logs.task_id` is ON DELETE SET NULL (preserve logs)
  - Events for active projects (active/planning/paused) are retained indefinitely
- **Verification**: per-type event deletion confirmed, JSON archive file created, hard delete CASCADE, physical file deletion

### #115 — Orphan File Cleanup (Weekly Batch)

- [ ] **Status**: pending
- **Blocked by**: #114 (hard delete), Phase 1 (#13 project_files table)
- **Files**: `packages/server/src/queues/cleanup-worker.ts` (modify), `packages/server/src/services/orphan-cleaner.ts` (new)
- **Changes**:
  - [ ] `orphan-cleaner.ts` — `cleanOrphanFiles()`: ① scan all files in UPLOAD_DIR, ② query `project_files` table filepath list, ③ files not in table = orphan files identified, ④ exclude `archives/` directory (protect archive files), ⑤ delete orphan files + Pino log: `{ orphanCount, freedBytes }`
  - [ ] `cleanup-worker.ts` — weekly cron `0 2 * * 0` (every Sunday 02:00). Call `cleanOrphanFiles()`
  - [ ] Disk warning — if UPLOAD_DIR > 10GB, emit `system:disk_warning` WS event + Pino warning log (check together during cleanup run)
- **Key Specs**:
  - Orphan file detection: files in `fs.readdir(UPLOAD_DIR)` result that are absent from `project_files.filepath`
  - Exclude files under `archives/` (task_events archives)
  - Disk warning threshold: 10GB (same criterion as `GET /api/system/health` diskUsage)
- **Verification**: orphan file detection + deletion, archives protected, disk warning emitted

---

## Backup & Recovery

### #116 — PostgreSQL Backup Automation (pg_dump + Retention Management)

- [ ] **Status**: pending
- **Blocked by**: Phase 1 (#1 Docker Compose)
- **Files**: `scripts/backup-db.sh` (new), `packages/server/src/queues/cleanup-worker.ts` (modify)
- **Changes**:
  - [ ] `backup-db.sh` — pg_dump backup script: `pg_dump -Fc -d $DATABASE_URL > $BACKUP_DIR/ai_office_$(date +%Y%m%d_%H%M%S).dump`. Auto-delete backups older than 7 days: `find $BACKUP_DIR -name '*.dump' -mtime +7 -delete`. Env vars: `BACKUP_DIR` (default: `./backups/db/`), auto-create BACKUP_DIR if not exists
  - [ ] `cleanup-worker.ts` — cron `0 2 * * *` (daily 02:00). Call `child_process.execFile('bash', ['scripts/backup-db.sh'])`. Log execution result + file size via Pino. On failure, emit `system:backup_failed` WS event
  - [ ] Weekly VACUUM ANALYZE — cron `0 5 * * 0` (every Sunday 05:00). Run full-DB `VACUUM ANALYZE` (refresh statistics + reclaim space)
- **Key Specs**:
  - pg_dump option: `-Fc` (custom format, built-in compression)
  - Restore command: `pg_restore -d ai_office backup_file.dump`
  - Backup path: `./backups/db/` (overridable via `BACKUP_DIR` env var)
  - VACUUM: explicit VACUUM after bulk DELETE of `llm_call_logs` is in #113; this is weekly full-DB
- **Verification**: daily backup file created, 7-day-old backups deleted, VACUUM executed, backup failure notification

### #117 — Disaster Recovery Validation (Data Consistency Check Logic)

- [ ] **Status**: pending
- **Blocked by**: #29 (BullMQ), Phase 1 (#8 agents table, #10 tasks table), #31 (budget control)
- **Files**: `packages/server/src/services/integrity-checker.ts` (new), `packages/server/src/routes/system.ts` (modify)
- **Changes**:
  - [ ] `integrity-checker.ts` — data consistency validation service. `checkAndRepair()`: run within single transaction (SELECT FOR UPDATE to prevent race conditions). 6 validation steps:
    - a. Agent→Task: `working` status but `current_task_id` is NULL → revert status to `idle`
    - b. Agent→Task: `current_task_id` references non-existent task → set `current_task_id` NULL + `idle`
    - c. Task→Agent: `in_progress` status but `assigned_agent_id` is NULL → roll back status to `pending`
    - d. Task→Agent: `assigned_agent_id` agent's `current_task_id` is not this task → correct mismatch
    - e. Budget counter: compare Redis `budget:daily:{today}` vs. today's sum in `llm_call_logs` → if mismatch, reset Redis from DB
    - f. Meeting status: `in_progress` but more than 1 hour since start → force `completed`
  - [ ] After transaction completes, Pino log: `"Data consistency check: {fixed} issues resolved"`. On failure: ROLLBACK + error log + user notification
  - [ ] `system.ts` extension — `POST /api/system/integrity-check` (manual run), auto-run once on server start
- **Key Specs**:
  - Auto-run on server restart: call `checkAndRepair()` in `app.ts` after DB connection
  - Redis budget reset basis: `SELECT SUM(cost_usd) FROM llm_call_logs WHERE DATE(created_at) = CURRENT_DATE`
- **Verification**: recovery confirmed per consistency violation scenario, transaction atomicity, auto-run on server start

---

## Graceful Shutdown

### #118 — Graceful Shutdown (SIGTERM Handling + Resource Cleanup)

- [ ] **Status**: pending
- **Blocked by**: #27 (Fastify server), #29 (BullMQ), #30 (WebSocket)
- **Files**: `packages/server/src/lib/shutdown.ts` (new), `packages/server/src/app.ts` (modify)
- **Changes**:
  - [ ] `shutdown.ts` — Graceful shutdown handler. `setupGracefulShutdown(app, workers, redis, pool)`: register `process.on('SIGTERM', handler)`. 5-stage shutdown sequence:
    1. Stop accepting new requests — `app.close()` (Fastify server.close, reject new HTTP/WS)
    2. BullMQ Worker close — `worker.close()` (stop polling new jobs), wait for active jobs to complete (max 30 seconds). LLM calls not completed within 30s → abort + roll back task status to `pending`
    3. WebSocket cleanup — send `system:server_restart` event to connected clients → close all WS connections
    4. Resource release — close Redis connection (`redis.quit()`), drain PostgreSQL pool (`pool.end()`)
    5. `process.exit(0)`
  - [ ] `app.ts` — call `setupGracefulShutdown()` at end of server initialization
  - [ ] PM2 integration — kill_timeout: 35000 (35s = internal 30s + 5s buffer). On `system:server_restart` WS event, client enters auto-reconnect mode
- **Key Specs**:
  - SIGTERM → 30s wait → roll back incomplete tasks to pending → release resources → exit(0)
  - PM2: `kill_timeout: 35000`, `autorestart: true`, `max_restarts: 10`
  - Agents in `working` state are recovered by integrity check (#117) after restart
- **Verification**: SIGTERM received → sequential shutdown, wait for in-progress jobs, WS event sent, resources released

---

## E2E Tests

### #119 — E2E Tests (Core User Flows)

- [ ] **Status**: pending
- **Blocked by**: Phase 2 all (#26~#60), #109 (cost optimization)
- **Files**: `packages/e2e/tests/core-flow.spec.ts` (new), `packages/e2e/tests/cost-management.spec.ts` (new), `packages/e2e/playwright.config.ts` (new/modify)
- **Changes**:
  - [ ] `core-flow.spec.ts` — core user flow E2E: ① login (enter Access Code → JWT issued → main screen), ② agent creation (CRUD, status check), ③ project creation + task creation, ④ chat (Direct + Auto-Routed mode), ⑤ task execution → LLM call → result check → 2D canvas agent state change confirmed
  - [ ] `cost-management.spec.ts` — cost management E2E: ① settings page budget configuration, ② enter cost dashboard + period-based queries, ③ budget warning/exceeded notification display confirmed
  - [ ] Playwright config — baseURL: `http://localhost:3000`, timeout: 60s. LLM call mock: Playwright route intercept to mock LiteLLM proxy response (prevent E2E costs)
- **Key Specs**:
  - Playwright E2E (cross-browser, Canvas element testing supported)
  - LLM mock: `page.route('**/v1/chat/completions', handler)` → return fixed response
  - Key assertions: login → agent creation → chat → task completion end-to-end flow
- **Verification**: core flow E2E passes, LLM mock working, cost dashboard E2E passes

---

## Unit & Integration Tests

### #120 — Phase 7 Unit Tests (Required Coverage 80%+)

- [ ] **Status**: pending
- **Blocked by**: #109, #113, #114, #115, #117, #118
- **Files**: `packages/server/tests/unit/cost-optimizer.test.ts` (new), `packages/server/tests/unit/usage-aggregator.test.ts` (new), `packages/server/tests/unit/archive-service.test.ts` (new), `packages/server/tests/unit/orphan-cleaner.test.ts` (new), `packages/server/tests/unit/integrity-checker.test.ts` (new), `packages/server/tests/unit/shutdown.test.ts` (new)
- **Changes**:
  - [ ] Cost optimization — Haiku priority routing (Haiku selected for 80% of tasks), idle blocking (idle+priority4 → block, others allowed), Ollama expansion (formatting/conversion → prefer Ollama), `getCostOptimizationStats` accuracy
  - [ ] Aggregation/deletion — `aggregateAndPurge`: 10-day-old aggregate+delete transaction, `daily_usage_summary` ON CONFLICT idempotent, 90-day-old summary deletion, VACUUM call
  - [ ] Archiving — per-type retention periods (progress 7 days, status_changed 90 days, completed project 30 days), exclude manual_step_verified/error, JSON export
  - [ ] Consistency — 6 validation scenarios each (agent↔task bidirectional, budget Redis↔DB, meeting 1-hour exceeded), transaction rollback
  - [ ] Graceful Shutdown — SIGTERM handler registration, 5-stage order (close→worker→ws→redis→exit), 30s timeout rollback
- **Verification**: Vitest, coverage 80%+, all boundary value tests

### #121 — Phase 7 Integration Tests

- [ ] **Status**: pending
- **Blocked by**: #120 (unit tests), #110, #112, #116
- **Files**: `packages/server/tests/integration/cleanup-batch.test.ts` (new), `packages/server/tests/integration/cost-dashboard.test.ts` (new), `packages/server/tests/integration/backup-recovery.test.ts` (new)
- **Changes**:
  - [ ] Cleanup batch integration — insert `llm_call_logs` seed data → run cleanup worker → confirm `daily_usage_summary` created + logs older than 10 days deleted + task_events archiving confirmed
  - [ ] Cost API integration — Fastify inject: `GET /api/budget/report?period=month` response schema validation, `GET /api/analytics/tasks` + `GET /api/analytics/models` response accuracy
  - [ ] Backup/recovery integration — run `backup-db.sh` → confirm dump file created, run `integrity-checker` → intentionally corrupt data → recovery confirmed
- **Verification**: Fastify inject, DB initialization, full batch pipeline end-to-end
