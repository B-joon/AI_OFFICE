# Phase 6 Implementation Prompt Guide

> Run `/clear` between rounds, then paste the corresponding prompt
> All runtime commands (npm install, build, test, etc.) must run inside Docker containers
> Phase 1 (#1~#25) + Phase 2 (#26~#60) + Phase 3 (#61~#70) + Phase 4 (#71~#84) + Phase 5 (#85~#97) must be fully completed

---

## Round 1 — #98, #99 (Codemap Generator + TODO Parser)

```
Implement #98, #99 from @docs/TODO-phase6.md in order.

Phase 1~5 completed state:
- Server infra: auth (JWT), API (standard wrapper+AppError), WebSocket (broadcastEvent+gap recovery), BullMQ (6 queues+Worker)
- DB: schema.ts (16 tables), seed data
- Services: agent, agent-matcher, chat, task (state transitions+history), llm (callLlm+3-layer), project, skill, pipeline, agentStats, updateWorkflow
- Phase 3: model router, Rate Limiter, prompt caching, Provider Health, Ollama
- Phase 4: Teams (CRUD+succession+Auto-Form), Meeting (execution engine+Transcript+scheduling), Layout (editor+migration)
- Phase 5: SkillService (proficiency+level-up+4 triggers+autonomy scope), AgentStats (aggregation+API), Pipeline (9-stage+MANUAL_STEP), UpdateWorkflow (post-launch update), monitoring 4 views, pipeline/skill UI
- Frontend: MainLayout (3-panel), OfficeCanvas+engine (6 layers+AgentSprite), Zustand stores, Team/Meeting/Pipeline/Monitoring UI

Read these files first:
- packages/server/tsconfig.json (TypeScript Compiler API config reference)
- packages/shared/src/types.ts (existing types — Codemap type addition point)
- packages/server/package.json (check dependencies — typescript version)
- packages/server/src/db/schema.ts (tasks table — DevTodoItem related reference)

Order:
1. #98 Codemap Generator — scripts/codemap.ts (new) + packages/shared/src/types/codemap.ts (new):
   - TypeScript Compiler API-based AST parser — per-file export function/class/type/interface extraction, import dependency graph generation
   - codemap.json output format: `{ files: { [path]: { exports: [...], imports: [...] } }, dependencies: { [path]: string[] }, generatedAt: string }`
   - Single file incremental update mode — re-parse only changed files + JSON patch (~50-200ms target)
   - Batch mode — bulk parse on multiple file changes + single write, 500ms debounce for event burst prevention
   - CLI entry point — `npx ts-node scripts/codemap.ts [--watch] [--batch] [--file <path>]`
   - Types: `interface CodemapEntry { exports: ExportInfo[]; imports: ImportInfo[]; }` `interface Codemap { files: Record<string, CodemapEntry>; dependencies: Record<string, string[]>; generatedAt: string; }`

2. #99 TODO Parser — packages/server/src/services/dev-orchestrator/todo-parser.ts (new):
   - DevTodoItem[] parsing — `dependsOn`-based topological sort (Kahn's algorithm BFS), circular dependency detection returns `{ error: "circular_dependency", cycle: string[] }`
   - Task queue conversion — register sorted DevTodoItems in execution order to queue, dependency completion wait logic
   - Complexity-based timeout — simple: 10min (600,000ms), complex: 30min (1,800,000ms)
   - Input type: `DevTodoItem { id, title, description, files, dependsOn, complexity, changes, verification }`
   - Independent items can run in parallel, but CLI concurrency=1 so sequential dispatch

Rules:
- #98 and #99 are independent (AST parsing vs dependency sorting)
- #98 full regeneration: ~500 files 5-15s, ~2000 files 30-60s
- #98 during batch processing, new dispatch requests proceed with existing codemap (no waiting)
- #99 cycle detection: Kahn's algorithm — cycle exists when not all nodes visited
- Verify each item's Verification criteria before moving on
- Runtime commands must run inside Docker only
```

---

## Round 2 — #101, #102 (AGENT.md/Hooks + dev-tasks Queue Producer)

```
Implement #101, #102 from @docs/TODO-phase6.md.

Previous round (#98, #99) completed state:
- Codemap generator: scripts/codemap.ts (AST parsing, incremental update, batch mode, CLI entry point)
- Codemap types: packages/shared/src/types/codemap.ts (CodemapEntry, Codemap, ExportInfo, ImportInfo)
- TODO parser: packages/server/src/services/dev-orchestrator/todo-parser.ts (topological sort, cycle detection, queue conversion)

Read these files first:
- packages/server/src/lib/bullmq.ts or queue config file (BullMQ queue registration patterns)
- packages/shared/src/types.ts (existing type structure — DevTaskPayload/DevTodoItem type addition point)
- packages/server/src/services/task.ts (task state transition — dev-tasks queue registration branching point for code execution)
- packages/server/src/services/llm.ts (LLM call — code generation task detection logic reference)
- ecosystem.config.cjs (PM2 config — dev-orch process addition point)

Order:
1. #101 AGENT.md + CLI Hooks Setup:
   - AGENT.md — Role (automated dev agent), Rules (follow existing conventions, strict TS, read before modifying files, update tests together, no secrets), Project Structure (packages/server, client, shared)
   - CLI Hooks config — .claude/settings.json: PostToolUse.Write → `npm run lint:fix -- --quiet ${file}`, Stop → `npm run typecheck && npm run test -- --run --reporter=json`
   - PM2 ecosystem config — add `ai-office-dev-orch` process to ecosystem.config.cjs (independent from server)

2. #102 dev-tasks Queue Producer — packages/server/src/services/dev-orchestrator/dev-task-producer.ts (new) + packages/shared/src/types/dev-orchestrator.ts (new):
   - Type definitions (shared): DevTaskPayload, DevTodoItem, DevResultPayload, DevTodoResult
   - `enqueueDevTask(payload: DevTaskPayload)` — BullMQ dev-tasks queue registration, priority 1-4 mapping, callbackQueue="dev-results"
   - DevTaskPayload: `{ taskId, projectId, type: "code_gen"|"test"|"build"|"lint"|"refactor", todo: DevTodoItem[], context: { relatedFiles, requirements, previousAttempt? }, priority: 1|2|3|4, callbackQueue: "dev-results" }`
   - Runtime agent integration — on code execution needed tasks, decompose to TODO format then queue registration

Rules:
- #101 and #102 are independent (config files vs queue producer)
- #101 PostToolUse.Write: auto lint/format after file write
- #101 Stop: typecheck + test on CLI session end → pass results to verification gate
- #102 DevTodoItem.dependsOn is dev orchestrator internal ordering (different level from task_dependencies)
- Runtime commands must run inside Docker only
```

---

## Round 3 — #100, #103 (CLI Dispatcher + dev-results Consumer)

```
Implement #100, #103 from @docs/TODO-phase6.md.

Previous round (#101, #102) completed state:
- Codemap: scripts/codemap.ts (AST parsing+incremental+batch)
- TODO parser: dev-orchestrator/todo-parser.ts (topological sort+cycle detection)
- AGENT.md + CLI Hooks: AGENT.md, .claude/settings.json (PostToolUse.Write+Stop)
- dev-tasks producer: dev-orchestrator/dev-task-producer.ts + shared/types/dev-orchestrator.ts (DevTaskPayload, DevTodoItem, etc.)

Read these files first:
- scripts/codemap.ts (codemap.json output — context to inject into CLI prompts)
- packages/server/src/services/dev-orchestrator/todo-parser.ts (sorted DevTodoItem — CLI dispatch input)
- packages/server/src/services/dev-orchestrator/dev-task-producer.ts (DevTaskPayload structure — result received by consumer)
- packages/shared/src/types/dev-orchestrator.ts (DevTaskPayload, DevResultPayload, DevTodoResult types)
- packages/server/src/services/task.ts (runtime task status update — consumer API calls)
- packages/server/src/services/llm.ts (llm_call_logs recording pattern — tokenUsage recording)

Order:
1. #100 CLI Dispatcher — packages/server/src/services/dev-orchestrator/cli-dispatcher.ts (new):
   - `dispatchToCli(options)` — `spawn("claude", ["-p", prompt, "--model", modelHint, "--output-format", "json", "--max-turns", "20"])`, cwd=project root, env inherited
   - Prompt builder — combine codemap + relatedFiles + requirements + previousAttempt, generate self-contained task spec
   - max-turns reached handling — detect JSON output `stop_reason: "max_turns"` → run verification gate → pass=completed, fail=partial → retry (max 2), partial 2x → user notification
   - Process management — SIGTERM → 10s wait → SIGKILL, stdout/stderr buffer collection → DevResultPayload.logs
   - Type: `CliDispatchOptions { todoItem: DevTodoItem; relatedFiles: string[]; requirements: string; modelHint?: string; previousAttempt?: { error, approach } }`
   - Concurrent execution: concurrency=1 (file conflict prevention)
   - Timeout: simple=600,000ms, complex=1,800,000ms

2. #103 dev-results Queue Consumer — packages/server/src/services/dev-orchestrator/dev-result-consumer.ts (new):
   - BullMQ Worker subscribing to dev-results queue — receive DevResultPayload
   - Result processing — completed: update runtime task to completed + tokenUsage → llm_call_logs record, failed: mark runtime task as failed + user notification, partial: retry only incomplete items (max 2)
   - tokenUsage → llm_call_logs: inputTokens, outputTokens, cacheReadTokens, totalCost (USD)
   - Report results as chat message — post task result summary to project chat
   - DevResultPayload: `{ taskId, status: "completed"|"failed"|"partial", results: DevTodoResult[], tokenUsage, logs, duration }`
   - Partial handling: keep completed changes, re-register only incomplete items as new DevTaskPayload

Rules:
- #100 and #103 are independent (CLI spawn vs queue consumer)
- #100 retry: include previous error in previousAttempt for prompt injection
- #103 partial: completed items preserved, only failed items re-registered to retry queue
- Runtime commands must run inside Docker only
```

---

## Round 4 — #104, #105 (Verification Gate + Progress Reporting)

```
Implement #104, #105 from @docs/TODO-phase6.md.

Previous round (#100, #103) completed state:
- Codemap: scripts/codemap.ts (AST parsing+incremental+batch)
- TODO parser: todo-parser.ts (topological sort+cycle detection)
- AGENT.md + Hooks: .claude/settings.json (PostToolUse.Write, Stop)
- dev-tasks producer: dev-task-producer.ts (enqueueDevTask + DevTaskPayload)
- CLI dispatcher: cli-dispatcher.ts (dispatchToCli, prompt builder, max-turns, process management)
- dev-results consumer: dev-result-consumer.ts (result processing, tokenUsage recording, partial retry)

Read these files first:
- packages/server/src/services/dev-orchestrator/cli-dispatcher.ts (verification gate integration point — post-CLI verification call)
- packages/server/src/ws/event-emitter.ts (WS event publishing pattern — task:progress event)
- packages/server/src/ws/ (existing WS handler structure — dev-progress handler addition point)
- packages/shared/src/types/dev-orchestrator.ts (DevTodoResult — buildResult/lintResult/testResult fields)
- packages/shared/src/constants.ts (WS_EVENTS — task:progress addition)

Order:
1. #104 Verification Gate — packages/server/src/services/dev-orchestrator/verification-gate.ts (new):
   - Verification pipeline order: lint (`npm run lint`) → typecheck (`npm run typecheck`) → test (`npm run test -- --run --reporter=json`). Run all stages even if earlier ones fail (collect full results)
   - DevTodoResult generation: `{ buildResult: { success, errors? }, lintResult: { success, warnings? }, testResult: { success, passed, failed, skipped } }`
   - On verification failure: extract error context — failure messages + file:line info included in previousAttempt.error for retry prompt injection
   - CLI Stop hook performs 1st verification → verification gate collects results → structures as DevTodoResult

2. #105 Progress Reporting Pipeline — packages/server/src/services/dev-orchestrator/progress-reporter.ts (new) + packages/server/src/websocket/handlers/dev-progress.ts (new):
   - Redis Pub/Sub publish: channel `dev-progress:{taskId}`, message `{ todoId, status: "started"|"completed"|"failed", progress: number }`. progress = completed todoItems / total todoItems × 100
   - Runtime server subscribe → WS relay: subscribe `dev-progress:{taskId}` → `task:progress` WS event (`{ taskId, agentId, progress: 0-100, message? }`)
   - Frontend debounce: 100ms (high-frequency event rendering load prevention)
   - Canvas: show progress in agent's speech bubble

Rules:
- #104 and #105 are independent (verification pipeline vs progress events)
- #104 pipeline: code gen → lint → typecheck → test → all pass=commit, fail=retry
- #105 Redis key: `dev-progress:{taskId}` (Pub/Sub channel, no TTL)
- #105 WS event: `task:progress { taskId, agentId, progress: 0-100, message? }`
- Runtime commands must run inside Docker only
```

---

## Round 5 — #106 (Dev Orchestrator Main Entry Point)

```
Implement #106 from @docs/TODO-phase6.md.

Previous round (#104, #105) completed state:
- Codemap: scripts/codemap.ts (AST parsing+incremental+batch+CLI)
- TODO parser: todo-parser.ts (topological sort+cycle detection)
- AGENT.md + Hooks: AGENT.md, .claude/settings.json
- dev-tasks producer: dev-task-producer.ts (enqueueDevTask)
- CLI dispatcher: cli-dispatcher.ts (dispatchToCli, prompt builder, max-turns, process management)
- dev-results consumer: dev-result-consumer.ts (result processing, tokenUsage, partial retry)
- Verification gate: verification-gate.ts (lint→typecheck→test pipeline, DevTodoResult generation)
- Progress reporter: progress-reporter.ts (Redis Pub/Sub → WS task:progress)

Read these files first:
- packages/server/src/services/dev-orchestrator/ (full directory — all module import structure overview)
- packages/server/src/services/dev-orchestrator/todo-parser.ts (parse → sort)
- packages/server/src/services/dev-orchestrator/cli-dispatcher.ts (dispatch execution)
- packages/server/src/services/dev-orchestrator/verification-gate.ts (verify then collect results)
- packages/server/src/services/dev-orchestrator/progress-reporter.ts (progress publishing)
- ecosystem.config.cjs (PM2 config — dev-orch process addition)

Tasks:
- #106 Main Entry Point — scripts/dev-orchestrator.ts (new) + ecosystem.config.cjs (modify):
  - BullMQ Worker consuming dev-tasks queue — receive DevTaskPayload → TODO parse (todo-parser) → dependency sort → CLI dispatch (cli-dispatcher) → verification gate (verification-gate) → progress report (progress-reporter) → register results to dev-results queue
  - State management: idle (queue empty) / processing (active>0) / error (CLI abnormal exit). Health check 30s interval ping
  - PM2 ecosystem addition: `ai-office-dev-orch` process (separate from runtime server)
  - Graceful shutdown: SIGTERM → SIGTERM current CLI process → 10s wait → SIGKILL, Worker close
  - concurrency=1 (file conflict prevention between CLI processes)
  - Model routing: complexity-based — simple → modelHint="haiku", complex → modelHint="sonnet"
  - Orchestrator unresponsive → runtime marks task as failed + user notification

Rules:
- Independent process — managed by PM2, separate from runtime server
- Full pipeline orchestration: receive → parse → sort → dispatch → verify → report → return
- This item is a solo round — all module integration so handled alone
- Runtime commands must run inside Docker only
```

---

## Round 6 — #107 (Unit Tests)

```
Implement #107 from @docs/TODO-phase6.md.

Previous round (#106) completed state:
- Phase 6 server all complete:
  - Codemap: scripts/codemap.ts (AST parsing+incremental+batch)
  - TODO parser: todo-parser.ts (topological sort+cycle detection)
  - CLI dispatcher: cli-dispatcher.ts (dispatchToCli+prompt builder+max-turns+process management)
  - dev-tasks producer: dev-task-producer.ts (enqueueDevTask)
  - dev-results consumer: dev-result-consumer.ts (result processing+partial retry)
  - Verification gate: verification-gate.ts (lint→typecheck→test)
  - Progress reporter: progress-reporter.ts (Redis Pub/Sub → WS)
  - Main entry point: scripts/dev-orchestrator.ts (BullMQ Worker+PM2)
  - AGENT.md + Hooks: .claude/settings.json

Read these files first:
- packages/server/src/services/dev-orchestrator/todo-parser.ts (test target — topological sort, cycle detection)
- packages/server/src/services/dev-orchestrator/cli-dispatcher.ts (test target — spawn, timeout, max-turns)
- packages/server/src/services/dev-orchestrator/verification-gate.ts (test target — lint/typecheck/test results)
- scripts/codemap.ts (test target — AST parsing, incremental update)
- packages/server/src/services/dev-orchestrator/progress-reporter.ts (test target — progress calculation)
- packages/server/tests/ (existing test structure — Phase 2~5 utilities+fixture patterns)
- vitest.config.ts (test configuration)

Tasks:
- #107 Phase 6 Unit Tests (80%+ coverage) — packages/server/src/services/dev-orchestrator/__tests__/ (new):
  - todo-parser.test.ts: topological sort order verification (A→B→C dependency → A,B,C order), circular dependency detection (A↔B → error return + cycle array), empty input → empty queue, independent items without dependencies → order preserved
  - cli-dispatcher.test.ts: spawn call argument verification ("claude", ["-p", ...]), timeout handling (simple=600s, complex=1800s → SIGTERM sent), max-turns reached partial logic, retry limit (>2 → failed). Use child_process mock
  - verification-gate.test.ts: lint failure → lintResult.success=false + errors, typecheck failure → buildResult.success=false, test failure → testResult.success=false + failed count, all pass → all result.success=true
  - codemap.test.ts: AST parsing result (export function/class/type extraction), incremental update (1 file changed → only that file re-parsed), batch debounce (multiple events within 500ms → single processing)
  - progress-reporter.test.ts: completed/total ratio (1/3 complete → progress=33), 0% / 100% boundary values, Redis Pub/Sub publish verification

Rules:
- Coverage target: 80%+ (todo-parser, cli-dispatcher, verification-gate, codemap, progress-reporter)
- child_process mock: spawn call argument/option verification, stdout/stderr stream simulation
- Redis mock: ioredis-mock or testcontainers
- Each module tested independently — dependent modules mock-injected
- Runtime commands must run inside Docker only
```

---

## Round 7 — #108 (Integration Tests)

```
Implement #108 from @docs/TODO-phase6.md.

Previous round (#107) completed state:
- Phase 6 unit tests all complete: todo-parser (topological sort+cycle), cli-dispatcher (spawn+timeout+max-turns), verification-gate (lint/type/test), codemap (AST+incremental+batch), progress-reporter (progress calculation)
- Coverage 80%+ achieved

Read these files first:
- packages/server/src/services/dev-orchestrator/__tests__/ (unit tests — reusable mock/fixture for integration tests)
- packages/server/tests/integration/ (existing integration test structure — Phase 2~5 patterns)
- scripts/dev-orchestrator.ts (main entry point — E2E flow start point)
- packages/server/src/services/dev-orchestrator/dev-task-producer.ts (queue registration)
- packages/server/src/services/dev-orchestrator/dev-result-consumer.ts (result processing)
- packages/server/src/ws/event-emitter.ts (WS event patterns)

Tasks:
- #108 Phase 6 Integration Tests — packages/server/src/__tests__/integration/dev-orchestrator.test.ts (new):
  - E2E flow: DevTaskPayload queue register → orchestrator consume → CLI mock execute → verification gate → DevResultPayload queue return → runtime task status update verify
  - Progress pipeline: Redis Pub/Sub publish → WS task:progress event receive verify
  - Failure/retry scenario: CLI timeout → SIGTERM sent verify, verification failure → partial → retry (previousAttempt included) → >2x → failed + user notification
  - Codemap integration: codemap.json generation → CLI prompt includes codemap data verify

Rules:
- Fastify inject-based API tests + BullMQ queue integration verify
- CLI mock required — no real claude CLI calls, spawn mock replacement
- WS event verification: task:progress event format + progress value
- Core E2E: queue register → orchestrator consume → CLI execute → verify → result return full flow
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
| 1 | #98, #99 | Codemap Generator + TODO Parser | 2 |
| 2 | #101, #102 | AGENT.md/Hooks + dev-tasks Producer | 2 |
| 3 | #100, #103 | CLI Dispatcher + dev-results Consumer | 2 |
| 4 | #104, #105 | Verification Gate + Progress Reporting | 2 |
| 5 | #106 | Main Entry Point | 1 |
| 6 | #107 | Unit Tests | 1 |
| 7 | #108 | Integration Tests | 1 |
| **Total** | | | **11** |
