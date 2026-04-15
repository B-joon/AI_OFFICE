# Phase 7 Implementation Prompt Guide

> Run `/clear` between rounds, then paste the corresponding prompt
> All runtime commands (npm install, build, test, etc.) must run inside Docker containers
> Phase 1 (#1~#25) + Phase 2 (#26~#60) + Phase 3 (#61~#70) + Phase 4 (#71~#84) + Phase 5 (#85~#97) + Phase 6 (#98~#108) must be fully completed

---

## Round 1 — #109, #110 (Haiku Priority Routing + Cost Dashboard)

```
Implement #109, #110 from @docs/TODO-phase7.md in order.

Phase 1~6 completed state:
- Server infra: auth (JWT), API (standard wrapper+AppError), WebSocket (broadcastEvent+gap recovery), BullMQ (6 queues+Worker)
- DB: schema.ts (16 tables — llm_call_logs, daily_usage_summary, budget_settings, model_pricing included)
- Services: agent, agent-matcher, chat, task, llm (callLlm+3-layer), project, skill, pipeline, agentStats, updateWorkflow
- Phase 3: model router (selectModel), Rate Limiter, prompt caching, Provider Health, Ollama integration
- Phase 4: Teams (CRUD+succession+Auto-Form), Meeting (execution engine+Transcript+scheduling), Layout (editor+migration)
- Phase 5: SkillService (proficiency+level-up), AgentStats (aggregation+API), Pipeline (9-stage), UpdateWorkflow, monitoring 4 views
- Phase 6: Dev Orchestrator (codemap, todo-parser, cli-dispatcher, verification-gate, progress-reporter)
- Frontend: MainLayout (3-panel), OfficeCanvas+engine, Zustand stores, Team/Meeting/Pipeline/Monitoring UI
- Budget API: GET/PATCH /api/budget complete (#32), dashboard basic UI (#52)

Read these files first:
- packages/server/src/services/model-router.ts (selectModel — Haiku priority routing modification point)
- packages/server/src/services/llm.ts (callLlm — idle block logic addition point)
- packages/server/src/queues/llm-worker.ts (pre-task agent status check)
- packages/server/src/db/schema.ts (daily_usage_summary, llm_call_logs table structures)
- packages/server/src/routes/budget.ts (budget API — cost report route extension point)
- packages/client/src/features/dashboard/ (existing dashboard UI structure)
- packages/shared/src/constants.ts (WS_EVENTS — budget:* event check)

Order:
1. #109 Haiku Priority Routing + Ollama Expansion — packages/server/src/services/cost-optimizer.ts (new) + model-router.ts (modify):
   - cost-optimizer.ts — cost optimization policy service. 4-tier strategy: ① prompt caching stats (Phase 3 #63 already implemented → savings aggregation only), ② Haiku priority routing (force Haiku for 80% of tasks), ③ Ollama expansion (formatting/conversion/translation + simple_chat added), ④ idle time LLM call blocking
   - selectModel() modification — task.type chat_routing, intent_classification, code_review, simple_code_gen → force Haiku. Default Haiku without complex flag, Sonnet+ only when complex
   - Ollama expansion — formatting/conversion/translation plus simple_chat (<50 char expected) added. When Ollama available, try before Haiku
   - Idle blocking — agent.status==='idle' + priority===4 (background) → block + budget:idle_blocked event. Allow priority 1 (user direct) and 2,3 (task in-progress)
   - getCostOptimizationStats() — caching savings, Haiku usage rate, Ollama usage rate, idle block count

2. #110 Cost Dashboard — packages/client/src/features/dashboard/CostDashboard.tsx (new) + CostChart.tsx (new) + CostBreakdown.tsx (new):
   - CostDashboard.tsx — tabs: Overview (day/week/month summary), By Agent (per-agent), By Model (per-model), Alerts (budget warning history). GET /api/budget/report?period=day|week|month
   - CostChart.tsx — daily cost trend line chart (last 30 days, per-model color coding). Lightweight chart library (recharts or lightweight-charts)
   - CostBreakdown.tsx — per-agent cost table + per-model pie chart (Haiku/Sonnet/Opus/GPT/Gemini/Ollama)
   - Real-time — budget:updated, budget:warning, budget:exceeded WS events refresh today's usage
   - API response: `{ period, data: [{ date, model, provider, totalCalls, tokensInput, tokensOutput, costUsd, avgLatencyMs, errorCount }], summary: { totalCost, avgDailyCost, topModel, topAgent } }`

Rules:
- #109 and #110 are independent (server cost policy vs client dashboard UI)
- #109 cost routing table: chat routing ~$0.005, code review ~$0.01, simple code ~$0.02, medium coding ~$0.25, complex architecture ~$1.50
- #110 daily_usage_summary + last 10 days llm_call_logs combined response
- Verify each item's Verification criteria before moving on
- Runtime commands must run inside Docker only
```

---

## Round 2 — #112, #113 (Performance Analytics + llm_call_logs Auto Cleanup)

```
Implement #112, #113 from @docs/TODO-phase7.md.

Previous round (#109, #110) completed state:
- Cost optimization: cost-optimizer.ts (4-tier strategy — caching stats+Haiku priority+Ollama expansion+idle blocking)
- model-router.ts modified (selectModel with Haiku priority routing applied)
- Cost dashboard: CostDashboard.tsx + CostChart.tsx + CostBreakdown.tsx (4 tabs, real-time WS reflect)

Read these files first:
- packages/server/src/db/schema.ts (llm_call_logs, daily_usage_summary, tasks table structures)
- packages/server/src/routes/budget.ts (budget API — analytics route addition reference)
- packages/server/src/queues/cleanup-worker.ts (cleanup queue — batch job addition point)
- packages/server/src/services/llm.ts (llm_call_logs recording pattern)
- packages/shared/src/types.ts (AgentStats type — taskThroughput, qualityScore, avgResponseTime, errorRate)
- packages/client/src/features/dashboard/ (existing dashboard structure — PerformanceView addition point)

Order:
1. #112 Task Success/Failure Analysis + Model Performance Comparison:
   - performance-analytics.ts (new) — getTaskAnalytics(period): tasks table aggregation (completed/failed/partial ratio, avg duration). getModelComparison(): per-model success rate, avg latency, avg cost, error rate. Based on llm_call_logs + daily_usage_summary
   - analytics.ts (new route) — GET /api/analytics/tasks?period=week|month, GET /api/analytics/models. JWT auth
   - PerformanceView.tsx (new) — dashboard performance tab: task success/failure donut chart, per-model comparison bar chart, agent performance ranking (AgentStats-based)
   - Model comparison columns: model, totalCalls, successRate, avgLatencyMs, avgCostPerCall, errorRate

2. #113 llm_call_logs Auto Cleanup + daily_usage_summary Aggregation:
   - usage-aggregator.ts (new) — aggregateAndPurge(retentionDays=10): ① aggregate llm_call_logs older than 10 days by (date, agent_id, model, provider, scope) groups, ② INSERT INTO daily_usage_summary ... ON CONFLICT DO UPDATE (idempotent), ③ total aggregate row (agent_id=NULL), ④ DELETE after aggregation + VACUUM ANALYZE
   - cleanup-worker.ts extension — cron '0 3 * * *' (daily 03:00): call aggregateAndPurge(). Pino log: { deletedRows, aggregatedRows, duration }
   - daily_usage_summary 90-day retention: DELETE WHERE date < CURRENT_DATE - 90
   - Transaction: aggregate INSERT + DELETE in single transaction (aggregation failure → no deletion)

Rules:
- #112 and #113 are independent (analytics service+UI vs batch cleanup)
- #113 SQL: INSERT INTO daily_usage_summary ... SELECT DATE(created_at), agent_id, model, provider, scope, COUNT(*), SUM(tokens_input), SUM(tokens_output), SUM(cost_usd), AVG(latency_ms), COUNT(*) FILTER (WHERE status_code >= 400) FROM llm_call_logs WHERE created_at < NOW() - INTERVAL '10 days' GROUP BY ...
- #113 aggregate INSERT + DELETE must be single transaction
- Runtime commands must run inside Docker only
```

---

## Round 3 — #114, #116 (task_events Archiving + PostgreSQL Backup)

```
Implement #114, #116 from @docs/TODO-phase7.md.

Previous round (#112, #113) completed state:
- Cost optimization: cost-optimizer.ts (Haiku priority+Ollama expansion+idle blocking)
- Cost dashboard: CostDashboard.tsx + CostChart.tsx + CostBreakdown.tsx
- Performance analytics: performance-analytics.ts + analytics.ts route + PerformanceView.tsx
- Log aggregation/cleanup: usage-aggregator.ts (aggregateAndPurge) + cleanup-worker.ts cron 03:00

Read these files first:
- packages/server/src/queues/cleanup-worker.ts (existing cron jobs — new batch addition point)
- packages/server/src/db/schema.ts (tasks, task_events, projects, project_files tables — CASCADE relationships)
- packages/server/src/lib/env.ts (UPLOAD_DIR env var check)
- docker-compose.yml (PostgreSQL container — pg_dump access path)
- ecosystem.config.cjs (PM2 config)

Order:
1. #114 task_events Archiving + Soft Delete 30-Day Hard Delete:
   - archive-service.ts (new):
     - archiveTaskEvents(): type-based retention — ① completed project (status=completed) events 30 days passed delete, ② progress type 7 days passed delete, ③ status_changed 90 days passed delete. archiveEvents: true projects export to JSON file (UPLOAD_DIR/archives/). manual_step_verified, error types excluded from deletion (audit records)
     - hardDeleteProjects(): deleted_at IS NOT NULL + 30 days passed → in transaction: project_files physical file delete + DELETE FROM projects CASCADE (tasks, task_events, task_dependencies, chat_messages, teams, meetings, meeting_participants, meeting_transcripts, project_files). VACUUM ANALYZE after completion
   - cleanup-worker.ts — archiveTaskEvents() cron '30 3 * * *' (03:30), hardDeleteProjects() cron '0 4 * * *' (04:00)
   - agents table NOT a CASCADE target (independent lifecycle from projects), llm_call_logs.task_id is ON DELETE SET NULL

2. #116 PostgreSQL Backup Automation:
   - scripts/backup-db.sh (new) — pg_dump -Fc -d $DATABASE_URL > $BACKUP_DIR/ai_office_$(date +%Y%m%d_%H%M%S).dump. Delete >7 days: find $BACKUP_DIR -name '*.dump' -mtime +7 -delete. BACKUP_DIR default: ./backups/db/, auto-create if missing
   - cleanup-worker.ts — pg_dump cron '0 2 * * *' (daily 02:00): child_process.execFile('bash', ['scripts/backup-db.sh']). On failure → system:backup_failed WS event
   - Weekly VACUUM ANALYZE — cron '0 5 * * 0' (every Sunday 05:00): full DB VACUUM ANALYZE
   - Restore command: pg_restore -d ai_office backup_file.dump

Rules:
- #114 and #116 are independent (event archiving vs DB backup)
- #114 active project (active/planning/paused) events preserved indefinitely
- #116 pg_dump -Fc (custom format, built-in compression)
- #116 llm_call_logs bulk DELETE VACUUM handled by #113, this is weekly full-DB
- Runtime commands must run inside Docker only
```

---

## Round 4 — #117, #118 (Disaster Recovery Verification + Graceful Shutdown)

```
Implement #117, #118 from @docs/TODO-phase7.md.

Previous round (#114, #116) completed state:
- Cost optimization: cost-optimizer.ts (Haiku priority+idle blocking)
- Cost dashboard: CostDashboard/CostChart/CostBreakdown
- Performance analytics: performance-analytics.ts + analytics.ts + PerformanceView.tsx
- Log aggregation/cleanup: usage-aggregator.ts (cron 03:00)
- Archiving: archive-service.ts (archiveTaskEvents 03:30, hardDeleteProjects 04:00)
- Backup: scripts/backup-db.sh (cron 02:00) + weekly VACUUM (Sunday 05:00)

Read these files first:
- packages/server/src/db/schema.ts (agents, tasks, meetings tables — integrity verification targets)
- packages/server/src/app.ts (server init — integrity check+shutdown call points)
- packages/server/src/queues/ (BullMQ Workers — graceful close targets)
- packages/server/src/ws/ (WebSocket connections — shutdown cleanup targets)
- packages/server/src/lib/redis.ts or Redis connection file (Redis quit target)
- packages/server/src/db/index.ts (PostgreSQL pool — end target)
- ecosystem.config.cjs (PM2 config — kill_timeout check)
- packages/server/src/routes/system.ts (system API — integrity-check route addition)

Order:
1. #117 Disaster Recovery Verification — packages/server/src/services/integrity-checker.ts (new) + system.ts (modify):
   - checkAndRepair(): single transaction (SELECT FOR UPDATE). 6 verifications:
     a. Agent working but current_task_id NULL → status restore to idle
     b. Agent current_task_id references non-existent task → NULL + idle
     c. Task in_progress but assigned_agent_id NULL → rollback to pending
     d. Task assigned_agent_id's current_task_id doesn't match this task → correct
     e. Budget counter: Redis budget:daily:{today} vs llm_call_logs today's total comparison → mismatch → reset Redis from DB
     f. Meeting in_progress + >1 hour since start → force completed
   - system.ts — POST /api/system/integrity-check (manual execution)
   - Auto run once on server start: call checkAndRepair() after DB connection in app.ts
   - Pino log: "Data consistency check: {fixed} issues resolved"

2. #118 Graceful Shutdown — packages/server/src/lib/shutdown.ts (new) + app.ts (modify):
   - setupGracefulShutdown(app, workers, redis, pool): process.on('SIGTERM', handler)
   - 5-stage shutdown sequence:
     ① app.close() — reject new HTTP/WS
     ② worker.close() — wait for active jobs max 30s. Incomplete LLM calls after 30s → abort + rollback tasks to pending
     ③ WebSocket — send system:server_restart event → close all WS
     ④ Redis quit() + PostgreSQL pool.end()
     ⑤ process.exit(0)
   - PM2: kill_timeout 35000 (30s+5s margin), autorestart: true, max_restarts: 10
   - Working agents recover via #117 integrity check on restart

Rules:
- #117 and #118 are independent (integrity verification vs shutdown sequence)
- #117 Redis budget reset: SELECT SUM(cost_usd) FROM llm_call_logs WHERE DATE(created_at) = CURRENT_DATE
- #118 SIGTERM → 30s wait → pending rollback → resource release → exit(0)
- Runtime commands must run inside Docker only
```

---

## Round 5 — #111, #115 (Monthly Cost Report + Orphan File Cleanup)

```
Implement #111, #115 from @docs/TODO-phase7.md.

Previous round (#117, #118) completed state:
- Cost optimization: cost-optimizer.ts (4-tier strategy)
- Cost dashboard: CostDashboard/CostChart/CostBreakdown
- Performance analytics: performance-analytics.ts + analytics.ts + PerformanceView.tsx
- Log aggregation/cleanup: usage-aggregator.ts (cron 03:00)
- Archiving: archive-service.ts (archiveTaskEvents 03:30, hardDeleteProjects 04:00)
- Backup: scripts/backup-db.sh (cron 02:00) + weekly VACUUM (Sunday 05:00)
- Integrity verification: integrity-checker.ts (6 verifications+server start auto+API)
- Graceful Shutdown: shutdown.ts (5-stage shutdown+PM2 kill_timeout 35s)

Read these files first:
- packages/server/src/services/cost-optimizer.ts (#109 created — getCostOptimizationStats usage)
- packages/server/src/routes/budget.ts (budget API — monthly report route extension point)
- packages/server/src/db/schema.ts (daily_usage_summary — monthly aggregation source)
- packages/server/src/services/archive-service.ts (#114 created — hardDeleteProjects deletes physical files → potential orphan files)
- packages/server/src/queues/cleanup-worker.ts (existing cron — weekly orphan file batch addition)
- packages/server/src/lib/env.ts (UPLOAD_DIR env var)

Order:
1. #111 Monthly Cost Report — packages/server/src/services/cost-report.ts (new) + budget.ts (modify):
   - generateMonthlyReport(year, month): daily_usage_summary aggregation — total cost, daily average, per-model distribution, per-agent Top 5, month-over-month change rate ((thisMonth-lastMonth)/lastMonth*100), cost optimization savings effect (getCostOptimizationStats: per-item caching/Haiku/Ollama/idle block)
   - budget.ts extension — GET /api/budget/report?period=month&year=2026&month=3 response adds monthlyReport field: { totalCost, avgDaily, byModel[], byAgent[], vsLastMonth, optimization: { caching, haiku, ollama, idleBlock } }
   - Performance analytics included — task success rate, per-model avg latency, error rate (using daily_usage_summary error_count, avg_latency_ms)
   - daily_usage_summary 90-day retention → max 3 months of reports supported

2. #115 Orphan File Cleanup (Weekly Batch) — packages/server/src/services/orphan-cleaner.ts (new):
   - cleanOrphanFiles(): ① scan all files in UPLOAD_DIR, ② query project_files.filepath list, ③ files not in table = orphan identified, ④ exclude archives/ (archive protection), ⑤ delete + Pino log: { orphanCount, freedBytes }
   - cleanup-worker.ts — weekly cron '0 2 * * 0' (every Sunday 02:00): call cleanOrphanFiles()
   - Disk warning — UPLOAD_DIR > 10GB → system:disk_warning WS event + Pino warning

Rules:
- #111 requires #109 (cost optimization) complete — uses getCostOptimizationStats()
- #115 requires #114 (archiving) complete — archives/ directory protection logic
- #111 and #115 are independent of each other (monthly report vs file cleanup)
- Runtime commands must run inside Docker only
```

---

## Round 6 — #119 (E2E Tests)

```
Implement #119 from @docs/TODO-phase7.md.

Previous round (#111, #115) completed state:
- Phase 7 all services complete:
  - Cost optimization: cost-optimizer.ts (4-tier)
  - Cost dashboard: CostDashboard/CostChart/CostBreakdown
  - Monthly report: cost-report.ts (generateMonthlyReport)
  - Performance analytics: performance-analytics.ts + analytics.ts + PerformanceView.tsx
  - Log aggregation/cleanup: usage-aggregator.ts (cron 03:00)
  - Archiving: archive-service.ts (03:30 + 04:00)
  - Orphan file cleanup: orphan-cleaner.ts (weekly Sunday 02:00)
  - Backup: backup-db.sh (02:00) + weekly VACUUM
  - Integrity verification: integrity-checker.ts (6 verifications+auto+API)
  - Graceful Shutdown: shutdown.ts (5-stage)

Read these files first:
- packages/e2e/ (existing E2E directory structure — follow existing patterns if present)
- playwright.config.ts (root or packages/e2e/ — existing Playwright config)
- packages/client/src/app/App.tsx (routing structure — test navigation)
- packages/client/src/features/auth/LoginPage.tsx (login UI — E2E starting point)
- packages/client/src/features/dashboard/CostDashboard.tsx (cost dashboard — E2E target)
- packages/shared/src/constants.ts (WS_EVENTS — E2E event verification)

Tasks:
- #119 E2E Tests — packages/e2e/tests/core-flow.spec.ts (new) + cost-management.spec.ts (new) + playwright.config.ts (new/modify):
  - core-flow.spec.ts — core flow:
    ① Login (Access Code input → JWT issued → main screen navigation)
    ② Agent creation (CRUD, status check)
    ③ Project creation + task creation
    ④ Chat (Direct + Auto-Routed modes)
    ⑤ Task execution → LLM call → result verification → 2D canvas agent status change
  - cost-management.spec.ts — cost management:
    ① Settings page budget configuration
    ② Cost dashboard entry + period-based queries
    ③ Budget warning/exceeded notification display
  - Playwright config: baseURL http://localhost:3000, timeout 60s
  - LLM mock: page.route('**/v1/chat/completions', handler) → fixed responses (E2E cost prevention)

Rules:
- LLM mock required — no real LLM calls, Playwright route intercept mocking
- Canvas elements: use Playwright canvas access approach (screenshot comparison or data-testid)
- This item is a solo round — E2E setup + 2 test files are complex
- Runtime commands must run inside Docker only
```

---

## Round 7 — #120 (Phase 7 Unit Tests)

```
Implement #120 from @docs/TODO-phase7.md.

Previous round (#119) completed state:
- E2E tests: core-flow.spec.ts (login→agent→chat→task flow) + cost-management.spec.ts (budget+dashboard)
- Playwright config: baseURL, LLM mock (route intercept)

Read these files first:
- packages/server/src/services/cost-optimizer.ts (test target — Haiku priority, idle blocking, Ollama expansion)
- packages/server/src/services/usage-aggregator.ts (test target — aggregateAndPurge, transactions)
- packages/server/src/services/archive-service.ts (test target — type-based retention, JSON export)
- packages/server/src/services/orphan-cleaner.ts (test target — orphan detection, archives protection)
- packages/server/src/services/integrity-checker.ts (test target — 6 verification scenarios)
- packages/server/src/lib/shutdown.ts (test target — 5-stage sequence, 30s timeout)
- packages/server/tests/ (existing test structure — pattern reference)
- vitest.config.ts (test configuration)

Tasks:
- #120 Phase 7 Unit Tests (80%+ coverage):
  - cost-optimizer.test.ts: Haiku priority routing (verify 80% tasks select Haiku), idle blocking (idle+priority4 → blocked, others allowed), Ollama expansion (formatting/conversion → Ollama preferred), getCostOptimizationStats accuracy
  - usage-aggregator.test.ts: aggregateAndPurge 10-day aggregation+deletion transaction, ON CONFLICT idempotent, 90-day summary deletion, VACUUM call verification
  - archive-service.test.ts: type-based retention (progress 7 days, status_changed 90 days, completed project 30 days), manual_step_verified/error excluded, JSON export verification
  - orphan-cleaner.test.ts: orphan file detection (files not in table), archives/ excluded, disk warning (>10GB)
  - integrity-checker.test.ts: each of 6 verifications (agent↔task bidirectional 4 types, budget Redis↔DB, meeting >1 hour), transaction rollback verification
  - shutdown.test.ts: SIGTERM handler registration, 5-stage sequence (close→worker→ws→redis→exit), 30s timeout→pending rollback

Rules:
- Coverage target 80%+ (cost-optimizer, usage-aggregator, archive-service, orphan-cleaner, integrity-checker, shutdown)
- DB mock: Drizzle query mock or testcontainers
- Redis mock: ioredis-mock
- fs mock: file system access mocking (orphan-cleaner, archive-service)
- Runtime commands must run inside Docker only
```

---

## Round 8 — #121 (Phase 7 Integration Tests)

```
Implement #121 from @docs/TODO-phase7.md.

Previous round (#120) completed state:
- Phase 7 unit tests all complete: cost-optimizer (Haiku/Ollama/idle), usage-aggregator (aggregation+deletion), archive-service (type-based retention), orphan-cleaner (orphan detection), integrity-checker (6 verifications), shutdown (5-stage)
- Coverage 80%+ achieved

Read these files first:
- packages/server/tests/unit/ (unit tests — reusable mock/fixture for integration tests)
- packages/server/tests/integration/ (existing integration test structure — Phase 2~6 patterns)
- packages/server/src/queues/cleanup-worker.ts (all batch jobs — cron schedule check)
- packages/server/src/routes/budget.ts (cost API — inject test target)
- packages/server/src/routes/analytics.ts (analytics API — inject test target)
- packages/server/src/services/integrity-checker.ts (integrity — intentional violation data verification)

Tasks:
- #121 Phase 7 Integration Tests:
  - cleanup-batch.test.ts (new): seed llm_call_logs → run cleanup worker → verify daily_usage_summary created + 10-day old deleted + task_events archived + orphan files cleaned
  - cost-dashboard.test.ts (new): Fastify inject — GET /api/budget/report?period=month schema validation, GET /api/analytics/tasks + GET /api/analytics/models response accuracy
  - backup-recovery.test.ts (new): backup-db.sh execution → dump file created verify, integrity-checker execution → intentional integrity violations (agent working+task NULL, task in_progress+agent NULL) → recovery verify

Rules:
- Fastify inject-based API tests + DB initialization
- Cleanup batch: seed data → execute → verify results full pipeline
- integrity-checker: intentional violation data INSERT → checkAndRepair() → SELECT verify recovery
- This round is Phase 7's last — complete all verification then wrap up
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
| 1 | #109, #110 | Haiku Priority Routing + Cost Dashboard | 2 |
| 2 | #112, #113 | Performance Analytics + llm_call_logs Cleanup | 2 |
| 3 | #114, #116 | Archiving + PostgreSQL Backup | 2 |
| 4 | #117, #118 | Integrity Verification + Graceful Shutdown | 2 |
| 5 | #111, #115 | Monthly Report + Orphan File Cleanup | 2 |
| 6 | #119 | E2E Tests | 1 |
| 7 | #120 | Unit Tests | 1 |
| 8 | #121 | Integration Tests | 1 |
| **Total** | | | **13** |
