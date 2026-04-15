# Phase 3 Implementation Prompt Guide

> Run `/clear` between rounds, then paste the corresponding prompt
> All runtime commands (npm install, build, test, etc.) must run inside Docker containers
> Phase 1 (#1~#25) + Phase 2 (#26~#60) must be fully completed

---

## Round 1 — #61, #64 (Model Router + Rate Limiter)

```
Implement #61, #64 from @docs/TODO-phase3.md in order.

Phase 2 completed state:
- Server infra: auth (JWT), API format (standard wrapper+AppError), WebSocket (broadcastEvent+gap recovery), BullMQ (6 queues+Worker)
- LLM: services/llm.ts (callLlm: OpenAI SDK+LiteLLM), services/llm-stream.ts, routes/llm.ts, services/provider.ts
- Agents: services/agent.ts (CRUD), services/prompt-builder.ts (3-layer), services/agent-matcher.ts (scoring)
- Budget: services/budget.ts (pre-debit), routes/budget.ts
- DB: schema.ts (16 tables), provider_settings, model_pricing tables
- Frontend: settings page ProviderSettings.tsx, BudgetSettings.tsx, PricingSettings.tsx

Read these files first:
- packages/server/src/services/agent.ts (agent query — role, llm_model fields)
- packages/server/src/services/llm.ts (callLlm signature — model parameter position)
- packages/server/src/db/schema.ts (agents.llm_model, provider_settings table)
- packages/server/src/services/provider.ts (provider query — isEnabled check)
- packages/server/src/lib/env.ts (REDIS_URL)

Order:
1. #61 Model router — services/model-router.ts: selectModel(agent, task?) → 3-tier priority (① llm_model manual override, ② role-model mapping Secretary→Haiku/Developer→Sonnet/Designer→Sonnet/Planner→Sonnet/Reviewer→gemini-2.5-flash/Researcher→gpt-4o/Custom→Sonnet, ③ complex→upgrade Haiku→Sonnet→Opus), provider disabled fallback, return: { model, provider, reason }
2. #64 Rate Limiter — services/rate-limiter.ts: checkRateLimit(provider, estimatedTokens) → Redis ZSET sliding window RPM/TPM (1-min window), internal caps (Anthropic 80%, OpenAI 75%, Google 85% — provider_settings.internal_ratio), 80% throttle (delay priority 3,4) / 100% block, concurrent requests (global≤5, per-provider≤3, Ollama≤1), ZSET TTL 120s

Rules:
- Both are independent so order is flexible
- #61 provider extraction: model prefix (claude-*→anthropic, gpt-*→openai, gemini/*→google, else→ollama)
- #64 Redis pipeline atomic execution (ZADD+ZREMRANGEBYSCORE+ZCARD in one go)
- #64 retryAfterMs: oldest request + 60000 - now
- Verify each item's Verification criteria before moving on
- Runtime commands like npm install must run inside Docker only
- File creation/modification only on local
```

---

## Round 2 — #63, #66 (Prompt Caching + Provider Health)

```
Implement #63, #66 from @docs/TODO-phase3.md.

Previous round (#61, #64) completed state:
- Model router: services/model-router.ts (selectModel: manual→role mapping→complexity upgrade, provider disabled fallback)
- Rate Limiter: services/rate-limiter.ts (ZSET sliding window RPM/TPM, 80%/100% thresholds, concurrent limits global≤5/provider≤3)

Read these files first:
- packages/server/src/services/prompt-builder.ts (buildSystemPrompt — cache_control insertion point)
- packages/server/src/services/llm.ts (callLlm — caching application point, Anthropic model branching)
- packages/server/src/services/provider.ts (provider query — health status addition point)
- packages/server/src/lib/env.ts (LITELLM_PROXY_URL, OLLAMA_BASE_URL)
- packages/server/src/ws/event-emitter.ts (broadcastEvent — provider status change events)

Order:
1. #63 Prompt caching — services/prompt-cache.ts: per-block SHA-256 hash (role prompt, personality, project conventions, Codemap), Redis storage (cache:hash:{blockType}:{entityId}). prompt-builder.ts modification: buildCachedMessages → insert cache_control: { type: 'ephemeral' } on stable blocks. llm.ts modification: Anthropic models→buildCachedMessages, other providers→regular messages. Cache invalidation: hash change → Redis update + POST /api/system/cache/invalidate manual
2. #66 Provider Health Monitor — services/provider-health.ts: 60s interval setInterval ping (Anthropic→Haiku "Hi", OpenAI→GET /v1/models, Google→GET /v1/models, Ollama→GET /api/tags), Redis cache (provider:health:{name} TTL 90s), status determination (connected: 200+≤5s, degraded: 200+>5s, disconnected: failure/401/403, cooldown: 429×3 consecutive), auto recovery detection → provider:status_changed WS event, full ping on server start

Rules:
- Both are independent so order is flexible
- #63 cacheable: Layer1~2 (role+personality), project conventions, Codemap / not cacheable: task files, conversation history
- #63 cache_control is Anthropic-only — not applied to other providers
- #66 ping timeout: 10s (separate from LLM call timeout)
- #66 Ollama ping success also caches model list (ollama:models TTL 300s)
- Runtime commands must run inside Docker only
```

---

## Round 3 — #62, #65, #67 (Ollama + Rate Limit Integration + Provider API)

```
Implement #62, #65, #67 from @docs/TODO-phase3.md.

Previous round completed state:
- Model router: services/model-router.ts (selectModel 3-tier)
- Rate Limiter: services/rate-limiter.ts (ZSET sliding window, thresholds, concurrent)
- Prompt caching: services/prompt-cache.ts (SHA-256 hash), prompt-builder.ts (cache_control insertion), llm.ts (Anthropic branching)
- Provider Health: services/provider-health.ts (60s ping, status determination, auto recovery)

Read these files first:
- packages/server/src/services/llm.ts (callLlm — Ollama branching + rate limit application point)
- packages/server/src/queues/llm-worker.ts (Worker — pre-task check point)
- packages/server/src/services/rate-limiter.ts (checkRateLimit signature)
- packages/server/src/services/provider-health.ts (health data structure)
- packages/server/src/routes/llm.ts (existing LLM routes — extension point)
- packages/server/src/services/provider.ts (provider service)
- packages/server/src/services/budget.ts (checkBudget — budget insufficient hold)
- packages/server/src/lib/env.ts (OLLAMA_BASE_URL, OLLAMA_MODEL)

Order:
1. #62 Ollama integration — services/ollama-client.ts: Ollama HTTP API client (POST /api/chat, POST /api/generate, GET /api/tags), concurrent request semaphore (Redis SETNX ollama:lock EX 180, DEL on completion), queue wait 30s timeout → budget check → Haiku fallback (llm_call_logs.fallback_reason='ollama_queue_timeout') or hold. queues/llm-worker.ts modification: provider=ollama → ollama-client, else → LiteLLM
2. #65 Rate Limit → LLM integration — services/llm.ts modification: pre-call checkRateLimit → allowed:false → wait retryAfterMs (max 3 attempts) → 3x blocked → moveToDelayed. 429 consecutive handling: Redis INCR ratelimit:429:{provider} TTL 60s, 3 consecutive → SET cooldown:{provider} EX 30 + provider:cooldown WS. During cooldown block: EXISTS cooldown:{provider} → immediate return. queues/llm-worker.ts modification: pre-task rate limit + concurrent check, INCR start/DECR complete (finally)
3. #67 Provider settings API extension — routes/llm.ts modification: GET /api/llm/providers extension (add rateLimit + health + cooldown), PATCH settings add internalRatio 0.5~1.0, GET /api/llm/providers/:provider/rate-limit (real-time RPM/TPM/concurrent usage), WS event definitions (provider:status_changed, provider:cooldown, provider:cooldown_ended)

Rules:
- #62→#65→#67 order (#65 integrates rate limiter, #67 needs both rate limit+health)
- #62 Ollama has no rate limit, semaphore only
- #65 concurrent INCR TTL 180s safety net (abnormal termination)
- #67 internalRatio defaults: Anthropic 0.8, OpenAI 0.75, Google 0.85
- #67 cooldown remaining time: based on Redis TTL cooldown:{provider}
- Runtime commands must run inside Docker only
```

---

## Round 4 — #68 (Settings Page UI Extension)

```
Implement #68 from @docs/TODO-phase3.md.

Previous round completed state:
- Model router + Rate Limiter + Prompt caching + Provider Health (#61, #63, #64, #66) — all services complete
- Ollama: services/ollama-client.ts (HTTP client, semaphore, Haiku fallback)
- Rate Limit integration: llm.ts + llm-worker.ts (pre-call check, 429 cooldown, delayed reschedule)
- Provider API: routes/llm.ts extension (rateLimit+health+cooldown, internalRatio, real-time rate-limit query, WS events)

Read these files first:
- packages/client/src/features/settings/ProviderSettings.tsx (Phase 2 basic UI — extension point)
- packages/client/src/stores/systemStore.ts (provider data/actions)
- packages/client/src/lib/ws-handler.ts (WS events → store dispatch — add provider:* handlers)
- packages/client/src/lib/api.ts (API fetch wrapper)
- packages/shared/src/types.ts (provider-related types)

Tasks:
- #68 Settings page UI extension — ProviderSettings.tsx modification: provider status badge real-time (provider:status_changed WS → Connected green/Disconnected red/Cooldown yellow+countdown/Degraded orange), RPM/TPM usage gauge bars (GET /api/llm/providers/:provider/rate-limit 5s polling, >80% yellow, 100% red), Internal Ratio slider (50%~100%, 5% steps, Save → PATCH settings). systemStore.ts extension: providerHealth Record<string, {status, latencyMs, cooldown}>, rateLimitUsage Record<string, {rpm, tpm, concurrent}>, WS event+polling updates. Ollama-specific section: available model list, queue waiting count, semaphore status

Rules:
- Meter updates: 5s REST polling (simplicity first)
- provider:cooldown → yellow badge + remaining time countdown
- provider:cooldown_ended → badge returns to normal
- Runtime commands must run inside Docker only
```

---

## Round 5 — #69, #70 (Unit Tests + Integration Tests)

```
Implement #69, #70 from @docs/TODO-phase3.md.

Previous round completed state:
- Phase 3 all services (#61~#67): model router, Ollama client, prompt caching, Rate Limiter, Rate Limit→LLM integration, Provider Health, provider API extension
- Phase 3 frontend (#68): settings page extension (real-time status badges, RPM/TPM meters, Ratio slider, Ollama section)

Read these files first:
- packages/server/src/services/model-router.ts (test target — selectModel)
- packages/server/src/services/rate-limiter.ts (test target — checkRateLimit)
- packages/server/src/services/prompt-cache.ts (test target — hash calculation+invalidation)
- packages/server/src/services/provider-health.ts (test target — ping+status determination)
- packages/server/src/services/ollama-client.ts (test target — semaphore+fallback)
- packages/server/tests/ (existing test structure — Phase 2 utilities)
- vitest.config.ts (test configuration)

Order:
1. #69 Unit tests (80%+ coverage) — packages/server/tests/unit/:
   - model-router.test.ts: 7 role auto-selection, llm_model manual override priority, complex→upgrade (Haiku→Sonnet→Opus), Ollama complex→Haiku switch, provider disabled fallback
   - rate-limiter.test.ts: sliding window (in-window count, out-of-window removal), 80% throttle / 100% block, concurrent (global 5, per-provider 3, Ollama 1), ZSET TTL 120s
   - prompt-cache.test.ts: SHA-256 hash accuracy, cache_control marker insertion position, hash change→invalidation, other providers not applied
   - provider-health.test.ts: ping success→connected, ping failure→disconnected, latency>5s→degraded, recovery detection
   - ollama-client.test.ts: semaphore lock/unlock, 30s timeout→Haiku fallback, budget insufficient→hold, response parsing
2. #70 Integration tests — packages/server/tests/integration/:
   - llm-routing.test.ts: chat→Secretary→model router auto-select→LLM call→rate limit record→cost record, agent role→correct model
   - rate-limiting.test.ts: RPM limit→delayed→window reset→resume, 429 consecutive 3x→30s cooldown→release→normal, provider recovery (disconnected→connected→WS), prompt caching (same agent consecutive→cache_control, change→new hash)
   - ollama-fallback.test.ts: Ollama→semaphore blocked→30s→Haiku fallback→fallback_reason recorded

Rules:
- Complete #69 first then #70 (integration tests build on unit tests)
- Redis mock: ioredis-mock or testcontainers-redis
- Time-dependent tests: use vi.useFakeTimers()
- LiteLLM/Ollama mock: MSW or nock
- Fastify inject-based API tests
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
| 1 | #61, #64 | Model Router + Rate Limiter | 2 |
| 2 | #63, #66 | Prompt Caching + Provider Health | 2 |
| 3 | #62, #65, #67 | Ollama + Rate Limit Integration + Provider API | 3 |
| 4 | #68 | Settings Page UI Extension | 1 |
| 5 | #69, #70 | Unit + Integration Tests | 2 |
| **Total** | | | **10** |
