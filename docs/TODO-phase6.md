# Phase 6: Dev Orchestrator — TODO

> **Source**: `docs/architecture/09-implementation.md` Phase 6
> **Depends on**: Phase 2 completed (#26~#60), Phase 3 completed (#61~#70)
> **References**: 04-llm-backend.md, 02-runtime-orchestrator.md, 05-database.md, 06-api.md, 07-frontend-engine.md

---

## Section A: Codemap Generator

### #98 — Codemap Generator (AST Parsing → codemap.json)
- [ ] **Status**: pending
- **Files**: `scripts/codemap.ts` (new), `packages/shared/src/types/codemap.ts` (new)
- **Blocked by**: —
- **Changes**:
  - [ ] Implement TypeScript Compiler API-based AST parser — extract exported functions/classes/types/interfaces per file, generate dependency graph (import relationships)
  - [ ] Define `codemap.json` output format — `{ files: { [path]: { exports: [...], imports: [...] } }, dependencies: { [path]: string[] } }`
  - [ ] Single-file incremental update mode — re-parse AST only for changed files + JSON patch (~50-200ms target)
  - [ ] Batch mode — bulk parse on multiple simultaneous file changes + single write, 500ms debounce to prevent event flood
  - [ ] CLI entrypoint — `npx ts-node scripts/codemap.ts [--watch] [--batch] [--file <path>]`
- **Key Specs**:
  - Full regeneration ~500 files: ~5-15s, ~2000 files: ~30-60s
  - If new dispatch request arrives during batch processing, proceed with existing codemap (no waiting)
  - Git-tracked, auto-regenerated on build
  - Types: `interface CodemapEntry { exports: ExportInfo[]; imports: ImportInfo[]; }` `interface Codemap { files: Record<string, CodemapEntry>; dependencies: Record<string, string[]>; generatedAt: string; }`
- **Verification**: 5 test project files → confirm codemap.json generated, 1 file change → incremental update speed ≤200ms, batch debounce behavior confirmed

---

## Section B: TODO Parser + Dependency Resolution

### #99 — TODO Parser (DevTodoItem[] → Dependency-Sorted Task Queue)
- [ ] **Status**: pending
- **Files**: `packages/server/src/services/dev-orchestrator/todo-parser.ts` (new)
- **Blocked by**: —
- **Changes**:
  - [ ] Parse DevTodoItem[] — topological sort based on `dependsOn` field, return error on circular dependency detection
  - [ ] Task queue conversion — register sorted DevTodoItems into queue in execution order, wait logic for dependent item completion
  - [ ] Complexity-based timeout setting — `simple`: 10 min, `complex`: 30 min
- **Key Specs**:
  - Input: `DevTodoItem { id, title, description, files, dependsOn, complexity, changes, verification }`
  - Dependency resolution: Kahn's algorithm (BFS topological sort), on cycle detection return `{ error: "circular_dependency", cycle: string[] }`
  - Independent items can run in parallel, but CLI concurrency=1 so dispatched sequentially
- **Verification**: 5 TODOs with dependencies → sort order verified, circular dependency input → error returned

---

## Section C: CLI Dispatcher

### #100 — CLI Dispatcher (Claude Code CLI `claude -p` Execution)
- [ ] **Status**: pending
- **Files**: `packages/server/src/services/dev-orchestrator/cli-dispatcher.ts` (new)
- **Blocked by**: #98, #99
- **Changes**:
  - [ ] Implement `dispatchToCli(options)` — `spawn("claude", ["-p", prompt, "--model", modelHint, "--output-format", "json", "--max-turns", "20"])`, cwd=project root, env inherited (ANTHROPIC_API_KEY etc.)
  - [ ] Prompt builder — combine codemap + relatedFiles + requirements + previousAttempt, generate self-contained task spec
  - [ ] Handle max-turns reached — detect `stop_reason: "max_turns"` in JSON output → run verification gate → if pass: completed, if fail: partial → retry (max 2), after 2 partials notify user
  - [ ] Process management — SIGTERM → 10s wait → SIGKILL, collect stdout/stderr buffers → include in DevResultPayload.logs
- **Key Specs**:
  - `CliDispatchOptions { todoItem: DevTodoItem; relatedFiles: string[]; requirements: string; modelHint?: string; previousAttempt?: { error, approach } }`
  - Concurrent execution: BullMQ Worker concurrency=1 (prevent file conflicts)
  - Timeout: simple=600,000ms (10 min), complex=1,800,000ms (30 min)
  - Retry: max 2, inject previous error into previousAttempt for prompt
- **Verification**: mock CLI process → confirm spawn call, confirm SIGTERM on timeout, confirm retry logic on partial

### #101 — AGENT.md + CLI Hooks Config File Creation
- [ ] **Status**: pending
- **Files**: `AGENT.md` (new), `.claude/settings.json` (new/modify)
- **Blocked by**: —
- **Changes**:
  - [ ] Write AGENT.md — Role (automated development agent), Rules (follow existing conventions, strict TS, read before modifying files, update tests together, no secrets), Project Structure (packages/server, client, shared)
  - [ ] CLI Hooks config — PostToolUse.Write: `npm run lint:fix -- --quiet ${file}`, Stop: `npm run typecheck && npm run test -- --run --reporter=json`
  - [ ] PM2 ecosystem config — `ai-office-dev-orch` process (independent from server)
- **Key Specs**:
  - PostToolUse.Write: auto lint/format after file write
  - Stop: typecheck + test on CLI session end → pass results to verification gate
- **Verification**: AGENT.md file exists, CLI Hooks JSON format validated

---

## Section D: Runtime ↔ Dev Orchestrator Integration

### #102 — dev-tasks Queue Producer (Runtime → Dev Orchestrator)
- [ ] **Status**: pending
- **Files**: `packages/server/src/services/dev-orchestrator/dev-task-producer.ts` (new), `packages/shared/src/types/dev-orchestrator.ts` (new)
- **Blocked by**: #28 (BullMQ queue setup)
- **Changes**:
  - [ ] Define DevTaskPayload/DevTodoItem/DevResultPayload/DevTodoResult types (shared package)
  - [ ] `enqueueDevTask(payload: DevTaskPayload)` — register task in BullMQ `dev-tasks` queue, priority 1-4 mapping, callbackQueue="dev-results"
  - [ ] Runtime agent integration point — on code execution task detected (Step 4-6 etc.) decompose into TODO format and enqueue
- **Key Specs**:
  - `DevTaskPayload { taskId, projectId, type: "code_gen"|"test"|"build"|"lint"|"refactor", todo: DevTodoItem[], context: { relatedFiles, requirements, previousAttempt? }, priority: 1|2|3|4, callbackQueue: "dev-results" }`
  - DevTodoItem.dependsOn is dev orchestrator internal ordering (different level from task_dependencies)
- **Verification**: DevTaskPayload created → confirm registered in dev-tasks queue, confirm priority set correctly

### #103 — dev-results Queue Consumer (Dev Orchestrator → Runtime)
- [ ] **Status**: pending
- **Files**: `packages/server/src/services/dev-orchestrator/dev-result-consumer.ts` (new)
- **Blocked by**: #28 (BullMQ queue setup), #102
- **Changes**:
  - [ ] Subscribe to `dev-results` queue as BullMQ Worker — receive DevResultPayload
  - [ ] Result processing — branch by status: `completed` → update runtime task to completed + record token usage in llm_call_logs, `failed` → mark runtime task as failed + notify user, `partial` → retry incomplete items only (max 2)
  - [ ] Record tokenUsage → llm_call_logs — inputTokens, outputTokens, cacheReadTokens, totalCost (USD)
  - [ ] Report result as chat message — post task result summary to that project's chat
- **Key Specs**:
  - `DevResultPayload { taskId, status: "completed"|"failed"|"partial", results: DevTodoResult[], tokenUsage: { inputTokens, outputTokens, cacheReadTokens, totalCost }, logs, duration }`
  - `DevTodoResult { todoId, status: "pass"|"fail"|"skip", summary, filesChanged, buildResult, lintResult, testResult, error? }`
  - partial handling: keep completed changes, re-enqueue only incomplete items as new DevTaskPayload
- **Verification**: completed result received → runtime task status updated, failed → notification published, partial → retry queue registered

---

## Section E: Verification Gate + Progress Reporting

### #104 — Verification Gate (Build/Lint/Typecheck/Test)
- [ ] **Status**: pending
- **Files**: `packages/server/src/services/dev-orchestrator/verification-gate.ts` (new)
- **Blocked by**: #100
- **Changes**:
  - [ ] Run verification pipeline — order: lint (`npm run lint`) → typecheck (`npm run typecheck`) → test (`npm run test -- --run --reporter=json`), run next stage even if previous fails (collect all results)
  - [ ] Generate DevTodoResult — buildResult, lintResult, testResult each include success/errors/warnings/passed/failed/skipped
  - [ ] Extract error context on verification failure — include failure messages + file:line info in previousAttempt.error for retry prompt injection
- **Key Specs**:
  - Pipeline: code generation → lint → typecheck → test → commit if all pass, retry with error context if fail
  - CLI Stop hook performs primary verification, verification gate aggregates results into DevTodoResult structure
  - Result format: `{ buildResult: { success, errors? }, lintResult: { success, warnings? }, testResult: { success, passed, failed, skipped } }`
- **Verification**: lint failure case → lintResult.success=false confirmed, all-pass case → all result.success=true confirmed

### #105 — Progress Reporting Pipeline (Redis Pub/Sub → WebSocket)
- [ ] **Status**: pending
- **Files**: `packages/server/src/services/dev-orchestrator/progress-reporter.ts` (new), `packages/server/src/websocket/handlers/dev-progress.ts` (new)
- **Blocked by**: #29 (WebSocket server), #100
- **Changes**:
  - [ ] Redis Pub/Sub publish — channel `dev-progress:{taskId}`, message: `{ todoId, status: "started"|"completed"|"failed", progress: number }`, progress = completed todoItems / total todoItems × 100
  - [ ] Runtime server subscribe → WebSocket forward — subscribe to `dev-progress:{taskId}` channel → forward as `task:progress` WS event to frontend (`{ taskId, agentId, progress, message? }`)
  - [ ] Frontend debounce — apply 100ms debounce (prevent high-frequency event rendering load, per 07-frontend-engine.md spec)
- **Key Specs**:
  - Redis key: `dev-progress:{taskId}` (Pub/Sub channel, no TTL)
  - WS event: `task:progress { taskId, agentId, progress: 0-100, message? }`
  - Canvas: show progress in agent speech bubble (100ms debounce)
- **Verification**: 1 of 3 TODOs completed → progress=33 event published, WS client receives task:progress confirmed

---

## Section F: Dev Orchestrator Main Process

### #106 — Dev Orchestrator Main Entrypoint
- [ ] **Status**: pending
- **Files**: `scripts/dev-orchestrator.ts` (new), `ecosystem.config.cjs` (modify)
- **Blocked by**: #98, #99, #100, #104, #105
- **Changes**:
  - [ ] Consume `dev-tasks` queue as BullMQ Worker — receive DevTaskPayload → parse TODOs → sort by dependency → dispatch to CLI → verification gate → enqueue result in `dev-results` queue
  - [ ] State management — idle (queue empty) / processing (active>0) / error (CLI abnormal exit), health check ping every 30s
  - [ ] Add PM2 ecosystem config — `ai-office-dev-orch` process (separate from runtime server), add to `ecosystem.config.cjs`
  - [ ] Graceful shutdown — handle SIGTERM: send SIGTERM to current CLI process → 10s wait → SIGKILL, close Worker
- **Key Specs**:
  - Independent process — managed by PM2, separate from runtime server
  - If orchestrator unresponsive, runtime marks that task as failed + notifies user
  - concurrency=1 (prevent file conflicts between CLI processes)
  - Model routing: complexity-based — simple → modelHint="haiku", complex → modelHint="sonnet"
- **Verification**: task registered in dev-tasks queue → orchestrator consumes and runs CLI → result returned in dev-results queue, PM2 start/stop operation confirmed

---

## Section G: Testing

### #107 — Phase 6 Unit Tests (Required Coverage 80%+)
- [ ] **Status**: pending
- **Files**: `packages/server/src/services/dev-orchestrator/__tests__/` (new)
- **Blocked by**: #98, #99, #100, #104, #105
- **Changes**:
  - [ ] TODO parser tests — topological sort order verification, circular dependency detection, empty input, independent items with no dependencies
  - [ ] CLI dispatcher tests — spawn call argument verification, timeout handling, partial logic on max-turns reached, retry count limit (child_process mock)
  - [ ] Verification gate tests — lint/typecheck/test success/failure combinations, DevTodoResult structure verification
  - [ ] Codemap generator tests — AST parsing results, incremental update, batch debounce
  - [ ] Progress calculation tests — completed/total ratio, 0% / 100% boundary values
- **Verification**: `npm run test -- --run packages/server/src/services/dev-orchestrator/` → all pass, coverage 80%+

### #108 — Phase 6 Integration Tests
- [ ] **Status**: pending
- **Files**: `packages/server/src/__tests__/integration/dev-orchestrator.test.ts` (new)
- **Blocked by**: #106, #107
- **Changes**:
  - [ ] E2E flow test — DevTaskPayload queue registration → orchestrator consumes → CLI mock execution → verification gate → DevResultPayload returned to queue → runtime task status updated
  - [ ] Progress pipeline test — Redis Pub/Sub published → WS event received confirmed
  - [ ] Failure/retry scenario — CLI timeout, verification failure → partial → retry → failed + notification after exceeding 2 retries
- **Verification**: `npm run test -- --run packages/server/src/__tests__/integration/dev-orchestrator.test.ts` → all pass
