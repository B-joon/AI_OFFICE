# Phase 1 Implementation Prompt Guide

> Run `/clear` between rounds, then paste the corresponding prompt
> All runtime commands (npm install, build, test, etc.) must run inside Docker containers

---

## Round 1 — #1, #2, #3 (Monorepo + Docker + Env Vars)

```
Implement #1, #2, #3 from @docs/TODO-phase1.md in order.

Order:
1. #1 Monorepo init — npm workspaces, tsconfig, directory structure
2. #2 Docker Compose — postgres, redis, litellm containers
3. #3 Environment variables — .env.example + Zod validation (env.ts)

Rules:
- Verify each item's Verification criteria before moving to the next
- Runtime commands like npm install must run inside Docker only
- File creation/modification only on local
```

---

## Round 2 — #4, #25 (Fastify Server + Test Environment)

```
Implement #4, #25 from @docs/TODO-phase1.md.

Previous round (#1, #2, #3) completed state:
- Monorepo: packages/server, client, shared structure, npm workspaces
- Docker: docker-compose.yml (postgres:17, redis:8, litellm), redis.conf, litellm_config.yaml
- Env vars: .env.example, packages/server/src/lib/env.ts (Zod validation)

Read these files first:
- packages/server/src/lib/env.ts
- package.json (root)
- packages/server/package.json
- packages/server/tsconfig.json

Order:
1. #4 Fastify server — app.ts (factory), server.ts (entry point), ecosystem.config.cjs (PM2)
2. #25 Test environment — vitest.config.ts, playwright.config.ts, test utilities

Rules:
- Verify each item's Verification criteria before moving on
- Runtime commands like npm install must run inside Docker only
```

---

## Round 3 — #5, #6, #7 (DB Schema: agents, projects, tasks)

```
Implement #5, #6, #7 from @docs/TODO-phase1.md.

Previous round completed state:
- Monorepo + Docker + env vars setup complete
- Fastify server: packages/server/src/app.ts, server.ts
- Tests: vitest.config.ts, playwright.config.ts, test utilities

Read these files first:
- packages/server/src/lib/env.ts (check DATABASE_URL)
- packages/server/package.json (check drizzle dependencies)

Order:
1. #5 agents table — create schema.ts + db/index.ts (Drizzle connection) + drizzle.config.ts
2. #6 projects table — add to schema.ts
3. #7 tasks + task_dependencies tables — add to schema.ts

Rules:
- schema.ts is source of truth — accumulate all tables here
- FK reference order matters: agents → projects → tasks → task_dependencies
- Generate migration with drizzle-kit generate for each item
- Runtime commands like npm install, drizzle-kit must run inside Docker only
```

---

## Round 4 — #8, #9, #10 (DB Schema: chat, teams, skills)

```
Implement #8, #9, #10 from @docs/TODO-phase1.md.

Previous round completed state:
- schema.ts has agents, projects, tasks, task_dependencies tables defined
- db/index.ts has Drizzle ORM + postgres driver connection complete
- drizzle.config.ts configured

Read these files first:
- packages/server/src/db/schema.ts (understand existing table structures)

Order:
1. #8 chat_messages table — including pg_trgm extension + GIN index
2. #9 teams table
3. #10 skills table

Rules:
- Add tables to existing schema.ts (do not create new files)
- FK refs: chat_messages → projects, agents / teams → projects, agents / skills → agents
- Generate migration for each item
- Runtime commands must run inside Docker only
```

---

## Round 5 — #11, #12, #13 (DB Schema: meetings, llm_logs, task_events)

```
Implement #11, #12, #13 from @docs/TODO-phase1.md.

Previous round completed state:
- schema.ts has agents, projects, tasks, task_dependencies, chat_messages, teams, skills tables defined

Read these files first:
- packages/server/src/db/schema.ts (understand all existing tables — check FK references)

Order:
1. #11 meetings + meeting_participants + meeting_transcripts (3 tables)
2. #12 llm_call_logs + daily_usage_summary (2 tables)
3. #13 task_events

Rules:
- #11 has 3 tables but is one TODO item — order: meetings → participants → transcripts
- FK refs: meetings → projects, teams, agents / llm_call_logs → agents, tasks / task_events → tasks, agents
- transcripts.reply_to is a self-referencing FK
- Generate migration for each item
- Runtime commands must run inside Docker only
```

---

## Round 6 — #14, #15, #16 (DB Schema: files, settings + seed)

```
Implement #14, #15, #16 from @docs/TODO-phase1.md.

Previous round completed state:
- schema.ts has all DB tables defined (agents, projects, tasks, task_dependencies, chat_messages, teams, skills, meetings, meeting_participants, meeting_transcripts, llm_call_logs, daily_usage_summary, task_events)

Read these files first:
- packages/server/src/db/schema.ts (understand all existing tables)

Order:
1. #14 project_files table — add to schema.ts
2. #15 budget_settings + provider_settings + model_pricing (3 tables) — add to schema.ts
3. #16 Seed data — create new seed.ts

Rules:
- #15's 3 tables are independent (no FKs), for settings data
- #16 seed must match exact column names from schema.ts
- Seed must be idempotent with ON CONFLICT DO NOTHING
- Seed targets: Secretary agent, provider_settings 4 rows, budget_settings 1 row, model_pricing major models
- Runtime commands must run inside Docker only
```

---

## Round 7 — #17 (Shared Types & Constants)

```
Implement #17 from @docs/TODO-phase1.md.

Previous round completed state:
- schema.ts complete (16 tables)
- seed.ts complete
- Server/client basic structure complete

Read these files first:
- packages/server/src/db/schema.ts (Drizzle InferSelectModel-based type extraction)
- packages/shared/src/ (check existing files)

Tasks:
- types.ts — DB type re-export (InferSelectModel/InferInsertModel), composite types (Agent, AgentStats, WsEvent<T>), literal unions (AgentStatus, TaskStatus, etc.), CharacterConfig, OfficeLayout, Notification interfaces
- constants.ts — status values, event names (WS_EVENTS), role names, priority mappings, office defaults (as const)

Rules:
- Source of truth is schema.ts — extract types from Drizzle, don't manually copy
- Must be importable from both client and server
- Runtime commands must run inside Docker only
```

---

## Round 8 — #18, #19 (PixiJS Setup + SPA Layout)

```
Implement #18, #19 from @docs/TODO-phase1.md.

Previous round completed state:
- Server: Fastify + DB schema + seed all complete
- Shared: packages/shared/src/types.ts, constants.ts complete (OfficeLayout etc. types defined)
- Client: Vite + React + Tailwind basic setup only

Read these files first:
- packages/shared/src/types.ts (OfficeLayout, CharacterConfig types)
- packages/client/package.json (current dependencies)
- packages/client/vite.config.ts

Order:
1. #18 PixiJS engine setup — copy assets from pixel-agents-main, PixiJS 8 + spritesheet config, office-layout.json, React+Vite+Tailwind+Zustand setup
2. #19 SPA 3-panel layout — App.tsx (routing), MainLayout.tsx (CSS Grid 3-panel), mobile responsive, Header

Rules:
- pixel-agents-main source: D:\나만의회사\pixel-agents-main\pixel-agents-main
- Rendering fully rewritten with PixiJS, only reuse pure logic (colorize, BFS pathfinding)
- office-layout.json goes in packages/server/src/config/
- Runtime commands must run inside Docker only
```

---

## Round 9 — #20, #21 (Login UI + Canvas Init)

```
Implement #20, #21 from @docs/TODO-phase1.md.

Previous round completed state:
- PixiJS 8 + spritesheet + texture atlas configured
- SPA 3-panel layout: App.tsx (routing), MainLayout.tsx (ChatPanel+OfficeCanvas+Dashboard)
- office-layout.json basic layout created

Read these files first:
- packages/client/src/app/App.tsx (routing structure)
- packages/client/src/app/MainLayout.tsx (3-panel layout)
- packages/shared/src/types.ts (type references)

Order:
1. #20 Login screen — LoginPage.tsx + authStore.ts (Zustand) + API client basic setup
2. #21 PixiJS canvas — OfficeCanvas.tsx + engine/ directory (scene graph 6 layers, asset loading, game loop Ticker 30fps)

Rules:
- #20 API calls implemented in Phase 2, here only UI + store + fetch wrapper
- #21 PixiJS Application separated from React rendering (useRef+useEffect pattern)
- Runtime commands must run inside Docker only
```

---

## Round 10 — #22, #23, #24 (Character + Bridge + Chat UI)

```
Implement #22, #23, #24 from @docs/TODO-phase1.md.

Previous round completed state:
- PixiJS canvas: OfficeCanvas.tsx + engine/ (scene graph 6 layers, asset loading, Ticker 30fps)
- Login: LoginPage.tsx + authStore.ts + API fetch wrapper
- SPA layout: 3-panel (ChatPanel placeholder empty, OfficeCanvas rendering)

Read these files first:
- packages/client/src/features/office/OfficeCanvas.tsx
- packages/client/src/features/office/engine/ (entire directory)
- packages/client/src/stores/ (all existing stores)
- packages/shared/src/types.ts (Agent, AgentStatus, CharacterConfig, etc.)

Order:
1. #22 AgentSprite — AnimatedSprite-based character, HSV palette swap, 5 state animations (idle/working/meeting/learning/offline), BFS pathfinding movement
2. #23 Zustand→PixiJS bridge — agentStore.ts + officeStore.ts + OfficeBridge.ts (subscribe → direct PixiJS manipulation)
3. #24 Chat panel UI — ChatPanel.tsx + MessageList.tsx + ChatInput.tsx + chatStore.ts (Direct/Auto-Routed modes)

Rules:
- #22 builds on Round 9's engine/, add AgentSprite to CharacterLayer
- #23 OfficeBridge is a pure class (not a React component), Zustand subscribe → PixiJS imperative API
- #24 Chat API implemented in Phase 2, here only UI + local state for verification
- Runtime commands must run inside Docker only
```

---

## Checklist

Before moving to next round after completion:

- [ ] Each item's **Verification** criteria passed
- [ ] Newly created files have correct import paths with existing files
- [ ] No TypeScript type errors (`tsc --noEmit`)
- [ ] Run `/clear` then paste next round prompt
