# Phase 3: Multi-LLM Routing — TODO

> **Source**: `docs/architecture/09-implementation.md` Phase 3
> **Depends on**: Phase 2 fully completed (#26~#60)
> **References**: 04-llm-backend.md, 02-runtime-orchestrator.md, 03-agent-system.md, 07-frontend-engine.md

---

## Model Routing

### #61 — Model Router Service (Agent Role-Based Auto Selection)
- [ ] **Status**: pending
- **Blocked by**: Phase 2 (#33 LLM call, #35 agent service)
- **Files**: `packages/server/src/services/model-router.ts` (new)
- **Changes**:
  - [ ] `selectModel(agent, task?)` — 3-tier priority logic: ① `agents.llm_model` non-null → always use (manual override), ② auto-select from role-model mapping table, ③ `task.complexity === 'complex'` → promote to one tier higher model
  - [ ] Role-model mapping constants — Secretary→`claude-haiku-4-5-20251001`, Developer→`claude-sonnet-4-6-20260217`, Designer→`claude-sonnet-4-6-20260217`, Planner→`claude-sonnet-4-6-20260217`, Reviewer→`gemini/gemini-2.5-flash`, Researcher→`gpt-4o`, Custom→`claude-sonnet-4-6-20260217`
  - [ ] Complexity promotion chain — `Haiku→Sonnet→Opus` (Opus has no further promotion), `gpt-4o` / `gemini/gemini-2.5-flash` stay as-is, Ollama→`claude-haiku-4-5-20251001` (Ollama unsuitable for complex tasks)
  - [ ] Provider disabled fallback — if selected model's provider has `isEnabled=false`, replace with another provider model of the same tier (return error if no replacement found)
- **Key Specs**:
  - Return: `{ model: string, provider: string, reason: 'manual' | 'role_based' | 'complexity_upgrade' | 'provider_fallback' }`
  - Provider extraction: determined by model prefix (`claude-*`→anthropic, `gpt-*`→openai, `gemini/*`→google, others→ollama)
  - Simple conversion/formatting tasks (`task.type === 'formatting' | 'conversion'`) → prefer Ollama
- **Verification**: Role-based auto model selection, manual override priority, complexity promotion, provider disabled fallback

---

### #62 — Ollama Integration (Local Model Client + Fallback)
- [ ] **Status**: pending
- **Blocked by**: #61, Phase 2 (#33 LLM call, #29 BullMQ)
- **Files**: `packages/server/src/services/ollama-client.ts` (new), `packages/server/src/queues/llm-worker.ts` (modify)
- **Changes**:
  - [ ] `ollama-client.ts` — Ollama HTTP API client (base: `http://localhost:11434`). `POST /api/chat` (chat), `POST /api/generate` (non-streaming). Health check: `GET /api/tags` (model list). Not OpenAI SDK compatible → direct HTTP calls
  - [ ] Concurrent request semaphore — Redis `SETNX ollama:lock <requestId> EX 180` (3-minute TTL safety net). `DEL ollama:lock` on completion. Lock failure → enter 30-second wait queue
  - [ ] Queue wait timeout 30s fallback — on timeout: ① check remaining budget → ② if budget available, fallback to LiteLLM Haiku + record `llm_call_logs.fallback_reason = 'ollama_queue_timeout'`, ③ if budget exhausted, notify user + put task on hold
  - [ ] BullMQ Worker branching — in `llm-worker.ts` check provider from model router result: ollama → use `ollama-client`, others → use LiteLLM OpenAI SDK
- **Key Specs**:
  - Env vars: `OLLAMA_BASE_URL` (default: `http://localhost:11434`), `OLLAMA_MODEL` (default: `llama3.2:3b`)
  - Ollama response: `/api/chat` → `{ message: { role, content } }`, `/api/generate` → `{ response: string }`
  - Ollama has no rate limit (local), concurrency controlled by semaphore only
- **Verification**: Ollama call success, concurrent request blocking + wait, 30s timeout → Haiku fallback, budget exhausted → hold

---

## Prompt Caching

### #63 — Prompt Caching Service (Anthropic cache_control)
- [ ] **Status**: pending
- **Blocked by**: Phase 2 (#36 prompt system, #33 LLM call)
- **Files**: `packages/server/src/services/prompt-cache.ts` (new), `packages/server/src/services/prompt-builder.ts` (modify), `packages/server/src/services/llm-call.ts` (modify)
- **Changes**:
  - [ ] `prompt-cache.ts` — SHA-256 hash calculation per cacheable block (role prompt, personality, project conventions, Codemap). Store hash in Redis (`cache:hash:{blockType}:{entityId}`) for change detection
  - [ ] `buildCachedMessages(agent, task?, project?)` — insert `cache_control: { type: 'ephemeral' }` markers on stable blocks. Prompt structure: `[system(role+personality, cached)] + [system(project+codemap, cached)] + [user messages(not cached)]`. Anthropic ephemeral cache 5-minute TTL auto-utilized
  - [ ] Cache invalidation — on block hash change detected, update Redis hash (API auto-creates new cache). Triggers: AGENT.md change, Codemap update, system prompt modification, personality edit. Manual: `POST /api/system/cache/invalidate`
  - [ ] LLM call integration — modify `llm-call.ts`: if Anthropic model → use `buildCachedMessages()`, other providers → regular messages (cache_control not supported)
- **Key Specs**:
  - Cacheable: role prompt (Layer1), personality (Layer2), project conventions, Codemap
  - Not cacheable: task-specific file contents, task description, chat conversation history
  - Cache hit saves 90% on input tokens (Anthropic pricing)
  - Codemap hash: full SHA-256 hash of `codemap.json` file
- **Verification**: cache_control markers inserted correctly, hash change → new cache created, not applied to other providers, manual invalidation

---

## Rate Limiting

### #64 — Provider Rate Limiter Service (Sliding Window)
- [ ] **Status**: pending
- **Blocked by**: Phase 1 (#15 provider_settings)
- **Files**: `packages/server/src/services/rate-limiter.ts` (new)
- **Changes**:
  - [ ] `checkRateLimit(provider, estimatedTokens)` — Redis ZSET sliding window (1-minute interval). RPM: `ZADD rate:{provider}:rpm <now_ms> <requestId>` → `ZREMRANGEBYSCORE 0 <now-60000>` → `ZCARD`. TPM: `ZADD rate:{provider}:tpm <now_ms> <requestId>:tokens=<N>` → parse tokens from member and sum. All operations atomic via Redis pipeline
  - [ ] Internal caps — N% of actual limit: Anthropic 80%, OpenAI 75%, Google 85% (defaults). Read from `provider_settings.internal_ratio` column, adjustable on settings page
  - [ ] Threshold behavior — 80% reached: throttle priority 3,4 tasks (delay). 100% reached: hold queue + wait for window reset. Return: `{ allowed: boolean, retryAfterMs?: number, currentRpm: number, currentTpm: number }`
  - [ ] Concurrent request limit — Redis INCR/DECR pattern: `concurrent:global` ≤ 5, `concurrent:{provider}` ≤ 3, Ollama ≤ 1 (separate semaphore #62). INCR on request start + TTL 180s (safety net), DECR on completion
  - [ ] ZSET key auto-cleanup — `EXPIRE rate:{provider}:* 120` (2 minutes, auto-delete inactive provider keys)
- **Key Specs**:
  - RPM calculation: `ZCARD rate:{provider}:rpm` (request count within window)
  - TPM calculation: `ZRANGEBYSCORE` → parse `tokens=N` from each member → sum
  - retryAfterMs: oldest request timestamp + 60000 - now (time until oldest exits window)
  - Ollama: rate limit not applied, semaphore only (#62)
- **Verification**: sliding window accuracy, 80%/100% thresholds, concurrent request limits, ZSET TTL cleanup

---

### #65 — Rate Limiting → LLM Call Service Integration
- [ ] **Status**: pending
- **Blocked by**: #64, Phase 2 (#33 LLM call, #29 BullMQ Worker)
- **Files**: `packages/server/src/services/llm-call.ts` (modify), `packages/server/src/queues/llm-worker.ts` (modify)
- **Changes**:
  - [ ] `llm-call.ts` modification — run `checkRateLimit(provider, estimatedTokens)` before LLM call. `allowed: false` → wait `retryAfterMs` then re-check (max 3 attempts). 3 consecutive blocks → BullMQ `job.moveToDelayed(retryAfterMs)` reschedule
  - [ ] 429 consecutive response handling — on 429 received from provider: Redis `INCR ratelimit:429:{provider}` + TTL 60s. 3 consecutive → `SET cooldown:{provider} 1 EX 30` (30s cooldown) + `provider:cooldown` WS event + user notification
  - [ ] Block requests during cooldown — `EXISTS cooldown:{provider}` → immediately return `{ allowed: false, retryAfterMs: TTL * 1000 }`. On cooldown release → `provider:cooldown_ended` WS event (Redis keyspace notification or 30s setTimeout)
  - [ ] BullMQ Worker modification — rate limit + concurrent request check before task processing. If blocked → `moveToDelayed(retryAfterMs)` auto-reschedule. Concurrent request INCR on task start, DECR on completion/failure (finally block)
- **Key Specs**:
  - Rate limit check is performed at Worker execution time, not queue entry (queue entry is always allowed)
  - Concurrent request counter: TTL 180s safety net against abnormal server termination (explicit DECR on normal operation)
- **Verification**: rate limit applied before LLM call, 3 consecutive 429s → 30s cooldown, blocked during cooldown, delayed reschedule

---

## Provider Management

### #66 — Provider Health Monitor Service
- [ ] **Status**: pending
- **Blocked by**: Phase 2 (#34 provider service)
- **Files**: `packages/server/src/services/provider-health.ts` (new), `packages/server/src/services/provider.ts` (modify)
- **Changes**:
  - [ ] `provider-health.ts` — periodic ping every 60s (`setInterval`): Anthropic → Haiku "Hi" call, OpenAI → `GET /v1/models`, Google → `GET /v1/models`, Ollama → `GET /api/tags`. Cache result in Redis (`provider:health:{name}`, TTL 90s, value: `{ status, latencyMs, checkedAt, error? }`)
  - [ ] Status determination — connected: 200 response + latency ≤ 5s. degraded: 200 response + latency > 5s. disconnected: ping failure or 401/403. cooldown: 3 consecutive 429s (integrated with Rate Limiter #65)
  - [ ] Auto recovery detection — on ping success for disconnected provider → switch to connected + `provider:status_changed` WS event + toast notification
  - [ ] On server start — immediately run one ping for all providers → set initial status
- **Key Specs**:
  - WS event: `provider:status_changed { provider, status, latencyMs?, error? }`
  - Ping timeout: 10s (dedicated to provider ping, separate from LLM call timeout)
  - Ollama ping success → also cache available model list (`ollama:models`, TTL 300s)
- **Verification**: periodic ping, status transitions (connected↔disconnected↔degraded), auto recovery detection, server start initialization

---

### #67 — Provider Settings API Extension (Rate Limit Usage + Status)
- [ ] **Status**: pending
- **Blocked by**: #64, #66, Phase 2 (#34 provider API)
- **Files**: `packages/server/src/routes/llm.ts` (modify), `packages/server/src/services/provider.ts` (modify)
- **Changes**:
  - [ ] `GET /api/llm/providers` extension — add to existing response: `rateLimit: { currentRpm, maxRpm, currentTpm, maxTpm, internalRatio }`, `health: { status, latencyMs, lastCheckedAt }`, `cooldown: { active: boolean, expiresAt?: ISO8601 }`
  - [ ] `PATCH /api/llm/providers/:provider/settings` extension — add `internalRatio` field. Zod: `z.number().min(0.5).max(1.0).optional()`. Defaults: Anthropic 0.8, OpenAI 0.75, Google 0.85
  - [ ] `GET /api/llm/providers/:provider/rate-limit` (new) — real-time RPM/TPM usage. Response: `{ rpm: { current, max, ratio }, tpm: { current, max, ratio }, concurrent: { current, max } }`. Direct Redis ZSET query
  - [ ] WS events — define `provider:status_changed`, `provider:cooldown`, `provider:cooldown_ended` events to be handled by frontend systemStore
- **Key Specs**:
  - internalRatio range: 0.5~1.0 (50%~100%), default varies by provider
  - cooldown remaining time: calculated from Redis `TTL cooldown:{provider}`
  - rate-limit endpoint: auth required, no rate limit applied to this endpoint (admin use)
- **Verification**: provider list includes rate limit/health, internalRatio change, real-time usage query, WS events

---

## Frontend

### #68 — Settings Page UI Extension (Rate Limit + Provider Real-time Status)
- [ ] **Status**: pending
- **Blocked by**: #67, Phase 2 (#54 settings page)
- **Files**: `packages/client/src/features/settings/ProviderSettings.tsx` (modify), `packages/client/src/stores/systemStore.ts` (modify)
- **Changes**:
  - [ ] Provider status badge real-time — `provider:status_changed` WS → badge color: Connected(green), Disconnected(red), Cooldown(yellow, remaining time countdown), Degraded(orange)
  - [ ] RPM/TPM usage gauge bars — real-time meter per provider. `GET /api/llm/providers/:provider/rate-limit` 5s polling. >80% yellow, 100% red
  - [ ] Internal Ratio settings — per-provider slider (50%~100%, 5% steps). Show default value + [Save] → `PATCH /api/llm/providers/:provider/settings`
  - [ ] systemStore extension — `providerHealth: Record<string, { status, latencyMs, cooldown }>`, `rateLimitUsage: Record<string, { rpm, tpm, concurrent }>`. Update via WS events + polling
- **Key Specs**:
  - Meter updates: 5s REST polling (simplicity first, can switch to WS push later)
  - Ollama-specific section: available model list, current queue wait count, semaphore lock status display
- **Verification**: provider status reflected in real-time, cooldown countdown, RPM/TPM meters, Ratio setting saved

---

## Testing

### #69 — Phase 3 Unit Tests (Required 80%+ Coverage)
- [ ] **Status**: pending
- **Blocked by**: #61~#66
- **Files**: `packages/server/tests/unit/model-router.test.ts` (new), `packages/server/tests/unit/rate-limiter.test.ts` (new), `packages/server/tests/unit/prompt-cache.test.ts` (new), `packages/server/tests/unit/provider-health.test.ts` (new), `packages/server/tests/unit/ollama-client.test.ts` (new)
- **Changes**:
  - [ ] Model router — 7 role-based auto selection, llm_model manual override priority, complex→promotion (Haiku→Sonnet→Opus), Ollama complex→Haiku switch, provider disabled fallback
  - [ ] Rate Limiter — sliding window (accurate in-window count, out-of-window removal), 80% throttle / 100% block, concurrent requests (global 5, per-provider 3, Ollama 1), ZSET TTL 120s
  - [ ] Prompt caching — SHA-256 hash accuracy, cache_control marker insertion position, hash change→invalidation, not applied to other providers
  - [ ] Provider Health — ping success→connected, ping failure→disconnected, latency>5s→degraded, recovery detection
  - [ ] Ollama — semaphore lock/unlock, 30s timeout→Haiku fallback, budget insufficient→hold, response parsing
- **Key Specs**:
  - Redis mock: ioredis-mock or testcontainers-redis
  - Time-dependent tests: use `vi.useFakeTimers()`
- **Verification**: all unit tests pass, 80%+ coverage

---

### #70 — Phase 3 Integration Tests
- [ ] **Status**: pending
- **Blocked by**: #61~#68
- **Files**: `packages/server/tests/integration/llm-routing.test.ts` (new), `packages/server/tests/integration/rate-limiting.test.ts` (new)
- **Changes**:
  - [ ] LLM routing E2E — chat message → Secretary → model router auto-select → LLM call → rate limit record → cost record. Verify correct model used per agent role
  - [ ] Ollama fallback — Ollama request → semaphore blocked → 30s wait → Haiku fallback → verify `llm_call_logs.fallback_reason` recorded
  - [ ] Rate limit scenario — RPM limit reached → request delayed → window reset → resume. 3 consecutive 429s → 30s cooldown → release → normal resume
  - [ ] Provider recovery — disconnected → ping success → connected switch → verify WS event emitted
  - [ ] Prompt caching — consecutive calls with same agent → cache_control markers included, prompt change → new hash
- **Key Specs**:
  - LiteLLM Proxy mock: MSW or nock
  - Redis real instance: testcontainers
  - Fastify inject-based API tests
- **Verification**: all integration tests pass, correct behavior per scenario

---

## Summary

| Area | TODO | Count |
|------|------|-------|
| Model Routing | #61~#62 | 2 |
| Prompt Caching | #63 | 1 |
| Rate Limiting | #64~#65 | 2 |
| Provider Management | #66~#67 | 2 |
| Frontend | #68 | 1 |
| Testing | #69~#70 | 2 |
| **Total** | **#61~#70** | **10** |
