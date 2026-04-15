# Phase 1: Foundation — TODO

> **Source**: `docs/architecture/09-implementation.md` Phase 1
> **Tech Stack**: Node 22, TypeScript 6, Fastify 5, React 19, PixiJS 8, Zustand 5, Drizzle ORM 0.45, BullMQ 5, Vite 6, Tailwind 4, PostgreSQL 17, Redis 8

---

## Infrastructure & Setup

### #1 — Monorepo Initialization & Project Structure Setup
- [x] **Status**: done
- **Files**: `package.json` (new), `tsconfig.json` (new), `packages/client/` (new), `packages/server/` (new), `packages/shared/` (new)
- **Changes**:
  - [x] Create root `package.json` — npm workspaces (`packages/*`), define main scripts (`dev`, `build`, `test`, `db:migrate`, `db:generate`, `db:seed`, `codemap`)
  - [x] Create root `tsconfig.json` base config + per-package `tsconfig.json` (shared, server, client). Set `paths` aliases like `@shared/*`
  - [x] `packages/server/` initial structure: `src/app.ts`, `src/server.ts`, `src/routes/`, `src/services/`, `src/db/`, `src/ws/`, `src/plugins/`, `src/lib/`, `src/types/`
  - [x] `packages/client/` initial structure: `src/app/`, `src/components/`, `src/features/`, `src/stores/`, `src/hooks/`, `src/lib/`, `src/types/`, `public/assets/`, `vite.config.ts`
  - [x] `packages/shared/src/` initial structure: `types.ts`, `constants.ts`
- **Key Specs**:
  - Manage `packages/shared`, `packages/server`, `packages/client` via npm workspaces
  - Build order: `shared → server → client` (shared is imported by both)
  - `dev` script: `concurrently "npm run dev:server" "npm run dev:client"` (server=tsx watch, client=vite 5173)
- **Verification**: `npm install` succeeds, empty `index.ts` in each package builds with tsc

---

### #2 — Docker Compose Infrastructure Setup
- [x] **Status**: done
- **Blocked by**: #1
- **Files**: `docker-compose.yml` (new), `redis.conf` (new), `litellm_config.yaml` (new)
- **Changes**:
  - [x] Write `docker-compose.yml` — postgres:17-alpine (5432), redis:8-alpine (6379), litellm:main-v1.63.11 (4000). volumes: postgres_data, redis_data. Include healthchecks
  - [x] Write `redis.conf` — maxmemory 256mb, volatile-lru, RDB snapshots (900/1, 300/10), AOF off, bind 0.0.0.0, protected-mode no
  - [x] Write `litellm_config.yaml` — register claude-haiku-4-5, claude-sonnet-4-6, claude-opus-4-6, gpt-4o, gemini-2.5-flash, ollama/llama3.2. drop_params: true, cache: false, num_retries: 0
- **Key Specs**:
  - PostgreSQL env: `POSTGRES_DB=ai_office`, user/password injected from `.env`
  - Redis: mount `./redis.conf:/usr/local/etc/redis/redis.conf`
  - LiteLLM: reference API keys via `os.environ/KEY` syntax. Ollama at `http://host.docker.internal:11434`
  - LiteLLM depends_on: postgres + redis healthy condition
- **Verification**: `docker-compose up -d && docker-compose ps` → all 3 services healthy

---

### #3 — Environment Variables (.env.example + Zod Validation)
- [x] **Status**: done
- **Blocked by**: #1
- **Files**: `.env.example` (new), `packages/server/src/lib/env.ts` (new)
- **Changes**:
  - [x] Write `.env.example` template — required: DATABASE_URL, REDIS_URL, ACCESS_CODE (8+ chars), JWT_SECRET (32+ chars). LLM keys: ANTHROPIC/OPENAI/GOOGLE (at least 1). optional: PORT(3000), LITELLM_PROXY_URL, OLLAMA_BASE_URL, UPLOAD_DIR, LOG_LEVEL
  - [x] Define Zod schema in `env.ts` — validate required fields, refine for at least 1 LLM key, defaults for optional fields. On failure: print missing fields + process.exit(1)
  - [x] UPLOAD_DIR, BACKUP_DIR auto-creation logic — `fs.mkdirSync(path, { recursive: true })`, error + exit on failure
- **Key Specs**:
  - `z.string().url()` for DATABASE_URL, REDIS_URL
  - `z.string().min(8)` for ACCESS_CODE, `z.string().min(32)` for JWT_SECRET
  - `.refine()` for at least one LLM API key
  - Import on first line of server startup → validate before DB/Redis connection
- **Verification**: Missing `.env` prints clear error message + process exits

---

### #4 — Fastify Server Basic Setup
- [x] **Status**: done
- **Blocked by**: #1, #3
- **Files**: `packages/server/src/app.ts` (new), `packages/server/src/server.ts` (new), `ecosystem.config.cjs` (new)
- **Changes**:
  - [x] `app.ts` — Fastify app factory function. Built-in Pino logger (level: env.LOG_LEVEL). CORS config. In production: serve client/dist via `@fastify/static` + SPA fallback (GET routes excluding API/WS → index.html)
  - [x] `server.ts` — entry point. Import env (Zod validation), create app, bind host 0.0.0.0 + PORT, basic SIGTERM graceful shutdown (Fastify close + log)
  - [x] `ecosystem.config.cjs` — PM2 config. ai-office-api: instances 1, max_memory_restart 512M, kill_timeout 35000, merge_logs, log_date_format
  - [x] `packages/server/tsconfig.json` — target ES2022, module NodeNext, paths config
- **Key Specs**:
  - Dev mode: `tsx watch packages/server/src/server.ts`
  - SPA fallback: `!req.url.startsWith('/api/')` && `!req.url.startsWith('/ws')` → `reply.sendFile('index.html')`
  - Pino JSON log format, PM2 auto-collects stdout/stderr
- **Verification**: `npm run dev:server` → localhost:3000 accessible, basic health route responds

---

## Database Schema

### #5 — DB Schema: agents table
- [x] **Status**: done
- **Blocked by**: #1, #2, #3
- **Files**: `packages/server/src/db/schema.ts` (new), `packages/server/src/db/index.ts` (new)
- **Changes**:
  - [x] `index.ts` — Drizzle ORM + postgres driver connection. Pool: max 10, idle timeout 30s. Use `DATABASE_URL` env var
  - [x] Define agents table in `schema.ts` — id(UUID PK), name(varchar 100), role(varchar 50, default 'custom'), personality(text), character_config(jsonb), status(varchar 20, default 'idle'), team_id(UUID FK→teams nullable), current_task_id(UUID nullable), llm_model(varchar 100 nullable), is_deleting(boolean default false), created_at, updated_at(.$onUpdateFn)
  - [x] Indexes: idx_agents_team(team_id), partial unique idx_agents_secretary_unique(role) WHERE role='secretary'
  - [x] `drizzle.config.ts` setup + `drizzle-kit generate` → create migration files
- **Key Specs**:
  - role enum: 'secretary' | 'developer' | 'designer' | 'planner' | 'reviewer' | 'researcher' | 'custom'
  - status enum: 'idle' | 'working' | 'meeting' | 'learning' | 'offline'
  - character_config JSONB: `{ spriteId, colorPalette, deskId, accessories[] }`
  - Secretary partial unique index ensures DB-level uniqueness
  - updated_at: Drizzle `.$onUpdateFn(() => new Date())` pattern (same for all tables)
- **Verification**: `npm run db:migrate` succeeds, verify table structure with `\d agents`

---

### #6 — DB Schema: projects table
- [x] **Status**: done
- **Blocked by**: #5
- **Files**: `packages/server/src/db/schema.ts` (modify)
- **Changes**:
  - [x] Define projects table — id(UUID PK), name(varchar 200), description(text), status(varchar 20, default 'planning'), pipeline_step(int 1-9 nullable), pipeline_step_status(varchar 20 nullable), revision_count(int default 0), deleted_at(timestamptz nullable), created_at, updated_at
  - [x] Index: idx_projects_active(status) WHERE deleted_at IS NULL
  - [x] Generate and apply migration
- **Key Specs**:
  - status enum: 'planning' | 'active' | 'paused' | 'completed'
  - pipeline_step CHECK(1-9), pipeline_step_status: 'in_progress' | 'pending_approval' | 'revision_requested' | 'approved'
  - Soft delete: deleted_at IS NULL = active records
- **Verification**: Migration succeeds, projects table created

---

### #7 — DB Schema: tasks + task_dependencies tables
- [x] **Status**: done
- **Blocked by**: #5, #6
- **Files**: `packages/server/src/db/schema.ts` (modify)
- **Changes**:
  - [x] tasks table — id(UUID PK), project_id(FK→projects CASCADE), title(varchar 500), description(text), status(varchar 20, default 'pending'), assigned_agent_id(FK→agents SET NULL), created_by(varchar 10, default 'user'), parent_task_id(FK→tasks CASCADE), depth(int 0-3), priority(int 1-4, default 3), started_at, pipeline_step, complexity(varchar 10, default 'simple'), result(jsonb), metadata(jsonb), error_count(int default 0), last_error(text), created_at, updated_at, completed_at
  - [x] tasks indexes (5): idx_tasks_project, idx_tasks_parent, idx_tasks_agent, idx_tasks_status(WHERE IN pending/assigned/in_progress), idx_tasks_priority(priority+created_at WHERE pending), idx_tasks_pipeline(WHERE NOT NULL)
  - [x] task_dependencies table — task_id(FK→tasks CASCADE), depends_on_id(FK→tasks CASCADE), PK(task_id, depends_on_id), CHECK(task_id != depends_on_id). Index: idx_task_deps_depends
  - [x] Generate and apply migration
- **Key Specs**:
  - status: 'pending' | 'assigned' | 'in_progress' | 'review' | 'completed' | 'failed'
  - priority 1-4: 1=user direct, 2=user triggered, 3=agent auto, 4=background (1:1 mapping to BullMQ priority)
  - depth 0-3: subtask depth limit
  - task_dependencies: sequential ordering (parent_task_id = hierarchy, this table = before/after relationships)
- **Verification**: tasks + task_dependencies tables created, FK/CHECK constraints work

---

### #8 — DB Schema: chat_messages table
- [x] **Status**: done
- **Blocked by**: #5, #6
- **Files**: `packages/server/src/db/schema.ts` (modify)
- **Changes**:
  - [x] chat_messages table — id(UUID PK), project_id(FK→projects CASCADE), agent_id(FK→agents SET NULL), sender_type(varchar 10, 'user'|'agent'|'system'), channel(varchar 10, default 'general', 'general'|'direct'), target_agent_id(FK→agents SET NULL), content(text), metadata(jsonb), created_at
  - [x] Indexes: idx_chat_project(project_id, created_at), idx_chat_direct(project_id, target_agent_id, created_at WHERE direct)
  - [x] pg_trgm extension + idx_chat_search GIN index (for ILIKE search)
  - [x] Generate and apply migration
- **Key Specs**:
  - sender_type: 'user'(human), 'agent'(AI agent), 'system'(auto-routing result, offline notice, budget alert, etc.)
  - channel: 'general'(project-wide), 'direct'(1:1 — target_agent_id required)
  - Phase 1 uses pg_trgm ILIKE search, switch to to_tsvector in Phase 2+
- **Verification**: Table created, pg_trgm extension active, GIN index created

---

### #9 — DB Schema: teams table
- [x] **Status**: done
- **Blocked by**: #5, #6
- **Files**: `packages/server/src/db/schema.ts` (modify)
- **Changes**:
  - [x] teams table — id(UUID PK), name(varchar 200), project_id(FK→projects CASCADE), lead_agent_id(FK→agents SET NULL), status(varchar 20, default 'active'), meeting_schedule(jsonb), succession_depth(int default 0, max 3), created_at, updated_at
  - [x] Indexes: idx_teams_project_id, idx_teams_lead_agent_id
  - [x] Generate and apply migration
- **Key Specs**:
  - status: 'active' | 'leaderless' (auto-transition when no lead)
  - meeting_schedule JSONB: `{ standUp: { enabled, cron, maxRounds }, retrospective: { ... } }`
  - succession_depth: auto-succession counter (stops at 3 → leaderless)
- **Verification**: Table created, FK constraints work

---

### #10 — DB Schema: skills table
- [x] **Status**: done
- **Blocked by**: #5
- **Files**: `packages/server/src/db/schema.ts` (modify)
- **Changes**:
  - [x] skills table — id(UUID PK), agent_id(FK→agents CASCADE), skill_type(varchar 50), level(varchar 20, default 'beginner'), proficiency(int 0-100, default 0), total_tasks(int default 0), approved_tasks(int default 0), rejected_tasks(int default 0), level_up_at(timestamptz nullable), created_at, updated_at. UNIQUE(agent_id, skill_type)
  - [x] Index: idx_skills_agent_id
  - [x] Generate and apply migration
- **Key Specs**:
  - skill_type examples: 'coding' | 'documentation' | 'research' | 'review' | 'design' | 'planning' | 'routing' | 'communication' | 'team_coordination' | custom
  - level: 'beginner' | 'intermediate' | 'advanced' | 'expert'
  - Single table merges skill definition + growth stats (no separate agent_skill_stats)
- **Verification**: Table created, UNIQUE constraint works

---

### #11 — DB Schema: meetings + meeting_participants + meeting_transcripts
- [x] **Status**: done
- **Blocked by**: #5, #6, #9
- **Files**: `packages/server/src/db/schema.ts` (modify)
- **Changes**:
  - [x] meetings table — id, type('stand_up'|'peer_review'|'brainstorm'|'retrospective'), project_id(FK CASCADE), team_id(FK SET NULL), facilitator_id(FK SET NULL), room_id(varchar 20), agenda(text), status(default 'scheduled'), scheduled_at, max_rounds(default 4, >=1), actual_rounds(default 0), summary, summary_model, decisions(jsonb), action_items(jsonb), token_usage(jsonb), started_at, ended_at, created_at, updated_at
  - [x] meeting_participants — meeting_id(FK CASCADE) + agent_id(FK CASCADE), composite PK
  - [x] meeting_transcripts — id, meeting_id(FK CASCADE), agent_id(FK SET NULL), round(>=1), content(text), reply_to(FK self), utterance_type('agree'|'disagree'|'supplement'|'question'|'propose'|'summarize'), token_count, created_at
  - [x] Indexes: meetings — idx_meetings_project, idx_meetings_room(WHERE scheduled/in_progress), idx_meetings_team(WHERE NOT NULL). transcripts — idx_transcript_meeting(meeting_id, round)
- **Key Specs**:
  - meetings.status: 'scheduled' | 'in_progress' | 'completed' | 'cancelled'
  - token_usage JSONB: `{ input, output, cost }` — records total token consumption for meeting
  - transcripts.reply_to: self-referencing FK for conversation thread tracking
- **Verification**: 3 tables created, FK cascade works, composite PK confirmed

---

### #12 — DB Schema: llm_call_logs + daily_usage_summary
- [x] **Status**: done
- **Blocked by**: #5, #7
- **Files**: `packages/server/src/db/schema.ts` (modify)
- **Changes**:
  - [x] llm_call_logs — id, agent_id(FK SET NULL), task_id(FK SET NULL), model(varchar 100), provider(varchar 50), scope('runtime'|'dev', default 'runtime'), tokens_input, tokens_output, cost_usd(NUMERIC 10,6), latency_ms, status_code, prompt(text), response(text), error_message, created_at. Indexes: idx_llm_logs_created, idx_llm_logs_agent, idx_llm_logs_task
  - [x] daily_usage_summary — id, date(DATE), agent_id(FK SET NULL), model, provider, scope, total_calls, tokens_input(BIGINT), tokens_output(BIGINT), cost_usd(NUMERIC 10,4), avg_latency_ms, error_count, created_at. 2 UNIQUE indexes: per-agent(WHERE NOT NULL) + total(WHERE NULL)
  - [x] Generate and apply migration
- **Key Specs**:
  - llm_call_logs: truncate prompt/response over 10,000 chars + "[truncated]" (service layer)
  - llm_call_logs auto-deleted after 10 days (Phase 7 batch), daily_usage_summary retained 90 days
  - cost_usd formula: `(tokens_input × input_cost / 1M) + (tokens_output × output_cost / 1M)`
- **Verification**: Tables created, NUMERIC precision confirmed

---

### #13 — DB Schema: task_events table
- [x] **Status**: done
- **Blocked by**: #5, #7
- **Files**: `packages/server/src/db/schema.ts` (modify)
- **Changes**:
  - [x] task_events — id(UUID PK), task_id(FK→tasks CASCADE), event_type(varchar 30), agent_id(FK→agents SET NULL), data(jsonb), created_at
  - [x] Indexes: idx_task_events(task_id, created_at), idx_task_events_agent(agent_id, created_at), idx_task_events_type(event_type, created_at)
  - [x] Generate and apply migration
- **Key Specs**:
  - event_type: 'created' | 'assigned' | 'started' | 'progress' | 'review_requested' | 'completed' | 'failed' | 'retried' | 'escalated' | 'approved' | 'rejected' | 'delegated' | 'paused' | 'resumed' | 'level_up'
  - data JSONB schema varies by event_type (e.g., assigned → `{ agentId, agentName, matchScore }`)
  - Archive records older than 90 days (Phase 7)
- **Verification**: Table created, 3 indexes confirmed

---

### #14 — DB Schema: project_files table
- [x] **Status**: done
- **Blocked by**: #6
- **Files**: `packages/server/src/db/schema.ts` (modify)
- **Changes**:
  - [x] project_files — id(UUID PK), project_id(FK→projects CASCADE), filename(varchar 500), filepath(varchar 1000, store UUID filename only), mime_type(varchar 200), size_bytes(bigint), uploaded_by('user'|'agent', default 'user'), metadata(jsonb default '{}'), created_at
  - [x] Index: idx_files_project(project_id)
  - [x] Generate and apply migration
- **Key Specs**:
  - filepath: store UUID filename only (e.g., "a1b2c3d4-...pdf"), full path = UPLOAD_DIR + filepath at runtime
  - metadata JSONB: `{ extractedText?: string, dimensions?: {w,h} }`
  - No DB changes needed when UPLOAD_DIR changes
- **Verification**: Table created, FK cascade works

---

### #15 — DB Schema: budget_settings + provider_settings + model_pricing
- [x] **Status**: done
- **Blocked by**: #5
- **Files**: `packages/server/src/db/schema.ts` (modify)
- **Changes**:
  - [x] budget_settings — id, daily_limit_usd(NUMERIC 10,2, >0), warning_threshold(int 1-100, default 80), block_threshold(int 1-100, default 100), allow_over_budget(bool default false), reset_hour(int 0-23, default 0), timezone(varchar 50, default 'Asia/Seoul'), scope('total'|'runtime'|'dev', default 'total'), updated_at. CHECK(warning <= block), UNIQUE(scope)
  - [x] provider_settings — id, provider(varchar 50 UNIQUE), rpm_limit(int nullable), tpm_limit(int nullable), internal_ratio(int 1-100, default 80), max_concurrent(int >=1, default 3), is_enabled(bool default true), updated_at
  - [x] model_pricing — id, model(varchar 100 UNIQUE), provider(varchar 50), input_cost_per_million(NUMERIC 10,4), output_cost_per_million(NUMERIC 10,4), is_local(bool default false), updated_at
  - [x] Generate and apply migration
- **Key Specs**:
  - budget_settings: 1 row per scope (total = upper limit, runtime/dev = sub-limits)
  - provider_settings: rate limit caps per 4 providers. API keys managed in .env only (not stored in DB)
  - model_pricing: basis for LLM cost calculation. Unregistered models → cost=0 + warning log
- **Verification**: 3 tables created, UNIQUE/CHECK constraints confirmed

---

## Seed & Types

### #16 — Seed Data Script (db:seed)
- [x] **Status**: done
- **Blocked by**: #5, #6, #9, #10, #15
- **Files**: `packages/server/src/db/seed.ts` (new)
- **Changes**:
  - [x] Create 1 Secretary agent — role='secretary', name='Secretary', default character_config (spriteId, colorPalette, deskId='desk-1'), initial skills: routing(beginner), communication(beginner), team_coordination(beginner)
  - [x] 4 rows for provider_settings — anthropic(rpm=null), openai(rpm=null), google(rpm=null), ollama(rpm=null, max_concurrent=1)
  - [x] 1 row for budget_settings — scope='total', daily_limit_usd=15.00, warning 80%, block 100%
  - [x] model_pricing for main models — Haiku 4.5($0.80/$4), Sonnet 4.6($3/$15), Opus 4.6($15/$75), GPT-4o($2.50/$10), Gemini 2.5 Flash, Ollama($0/$0 is_local=true)
- **Key Specs**:
  - Idempotent: ON CONFLICT DO NOTHING pattern (no duplicate inserts on re-run)
  - Default office layout managed in separate JSON file (handled in #18)
  - `npm run db:seed` = `tsx packages/server/src/db/seed.ts`
- **Verification**: Data exists in each table after seed, no errors on re-run

---

### #17 — Shared Types & Constants (packages/shared)
- [x] **Status**: done
- **Blocked by**: #5, #6, #7, #8, #9, #10
- **Files**: `packages/shared/src/types.ts` (new), `packages/shared/src/constants.ts` (new)
- **Changes**:
  - [x] `types.ts` — Re-export DB types based on Drizzle InferSelectModel/InferInsertModel. Composite types: Agent(AgentRow + skills[]), AgentStats(computed), WsEvent<T> wrapper. AgentStatus, AgentRole, TaskStatus, ProjectStatus as literal unions
  - [x] `types.ts` — Define interfaces: CharacterConfig, DeskSlot, MeetingRoom, FurnitureItem, OfficeLayout
  - [x] `types.ts` — Notification types: NotificationLevel('info'|'warning'|'error'|'success'), Notification interface
  - [x] `constants.ts` — Status values (AGENT_STATUS, TASK_STATUS, PROJECT_STATUS), event names (WS_EVENTS: 'agent:status_changed', 'task:progress', etc.), role names (AGENT_ROLES), priority mapping (TASK_PRIORITY), office defaults (OFFICE_DEFAULTS: maxDesks=12, meetingRooms=2, meetingRoomCapacity=6)
- **Key Specs**:
  - DB types auto-extracted from Drizzle schema → re-export from shared (source of truth = schema.ts)
  - All constants are `as const` typed
  - Importable from both client and server
- **Verification**: Shared types import succeeds in server/client, tsc type check passes

---

## Frontend

### #18 — 2D Office Engine Fork & PixiJS Project Setup
- [x] **Status**: done
- **Blocked by**: #1
- **Files**: `packages/client/` (modify), `packages/server/src/config/office-layout.json` (new)
- **Changes**:
  - [x] Copy reusable assets from pixel-agents-main (`D:\나만의회사\pixel-agents-main\pixel-agents-main`): PNG sprites (characters, furniture, floor, wall), HSV colorize.ts logic, BFS pathfinding logic, furniture catalog manifest.json, animation timing constants
  - [x] Add PixiJS 8.x + @pixi/spritesheet dependency, set up texture atlas build pipeline (free-tex-packer-core or manual atlas). Generate characters.json + furniture.json atlases
  - [x] Write `office-layout.json` default layout — tileSize=32, version=1, gridSize, desks 12(id/position/facing), meetingRooms 2(id/position/size/capacity/seats), walls[], furniture[]
  - [x] Install and configure React 19 + Vite 6 + Tailwind 4 + Zustand 5 client dependencies
- **Key Specs**:
  - Rendering fully rewritten from Canvas API → PixiJS (reuse pure logic/assets)
  - Texture atlas 2048x2048 (mobile compatible), target 10-15 draw calls
  - office-layout.json loaded on server start → memory cached → included in bootstrap API
  - Anchor point: characters (0.5, 1.0) bottom-center unified
- **Verification**: Vite dev server runs, PixiJS Application initializes, spritesheet loads

---

### #19 — SPA Base Layout (3-Panel Structure)
- [x] **Status**: done
- **Blocked by**: #18
- **Files**: `packages/client/src/app/App.tsx` (new), `packages/client/src/app/MainLayout.tsx` (new)
- **Changes**:
  - [x] `App.tsx` — React Router basic setup: `/login` (LoginPage), `/` (MainLayout, auth required)
  - [x] `MainLayout.tsx` — CSS Grid 3-panel: Header(top) + ChatPanel(left) + OfficeCanvas(center) + Dashboard(right). Drag-resize via react-resizable-panels
  - [x] Mobile support: below 768px → 3 bottom tabs [Chat] [Office] [Dashboard], Chat active by default
  - [x] Header component — project select dropdown (placeholder), system status area, settings button
- **Key Specs**:
  - CSS `@media (max-width: 768px)` + Zustand `useSystemStore.isMobile` (window.matchMedia)
  - Mobile Office tab inactive → `Ticker.stop()` (battery saving)
  - Default 3-panel ratio: 25% / 50% / 25% (resizable)
- **Verification**: 3-panel layout renders, resize works, tab switching below 768px

---

### #20 — Login Screen UI
- [x] **Status**: done
- **Blocked by**: #19
- **Files**: `packages/client/src/features/auth/LoginPage.tsx` (new), `packages/client/src/stores/authStore.ts` (new)
- **Changes**:
  - [x] `LoginPage.tsx` — Access Code input (password type), Login button, error message area (invalid code / rate limit exceeded). "AI Agent Office" title + centered card layout
  - [x] `authStore.ts` — Zustand store: `login(code)` → POST /api/auth/login → save JWT (localStorage), `logout()`, `verifyToken()` → POST /api/auth/verify. `token`, `isAuthenticated` state
  - [x] Auto-login: on app start validate stored JWT → skip login screen if valid
  - [x] API client base setup — fetch wrapper (auto-inject Authorization: Bearer header, redirect to login on 401)
- **Key Specs**:
  - POST /api/auth/login: `{ accessCode: string }` → `{ token: string }` (implemented in Phase 2, UI + store only here)
  - Errors: invalid code → "Invalid access code", Rate Limit → "Please try again later" + countdown
  - JWT stored in localStorage (single-user system, low XSS risk)
- **Verification**: Login screen renders, input + error display works (API mocked)

---

### #21 — PixiJS Canvas Initialization & Scene Graph
- [x] **Status**: done
- **Blocked by**: #18, #19
- **Files**: `packages/client/src/features/office/OfficeCanvas.tsx` (new), `packages/client/src/features/office/engine/` (new)
- **Changes**:
  - [x] `OfficeCanvas.tsx` — React component: manage PixiJS Application via useRef + useEffect (separate from React rendering). resizeTo container, cleanup: destroy(true, { children, texture, textureSource })
  - [x] Scene graph: Stage → FloorLayer → WallLayer → FurnitureLayer → CharacterLayer → EffectLayer → UILayer (6 Container layers)
  - [x] Asset loading pipeline: Assets.load(characters.json, furniture.json) → tilemap + furniture placement based on office-layout.json
  - [x] Game loop: Ticker.maxFPS=30, deltaTime interpolation, y-coordinate dirty flag zIndex sorting
- **Key Specs**:
  - ResizeObserver watches container size → app.renderer.resize()
  - Asset load failure: 3 retries → error screen on failure
  - Layer order = z-index (Floor bottom → UI top)
  - Texture GC: textureGCActive=true, textureGCMaxIdle=60
- **Verification**: Tilemap + furniture renders on PixiJS canvas, stable 30fps, responsive resize

---

### #22 — Agent Character Rendering & State Animations
- [x] **Status**: done
- **Blocked by**: #18, #21
- **Files**: `packages/client/src/features/office/engine/AgentSprite.ts` (new), `packages/client/src/features/office/engine/AnimationController.ts` (new)
- **Changes**:
  - [x] `AgentSprite` class — Container(sprite + name Text + status icon + speech bubble). AnimatedSprite based, apply HSV colorize.ts palette swap
  - [x] State animations: idle(wander 1-3s), working(typing 0.3s loop + monitor glow), meeting(sit), learning(book reading effect), offline(semi-transparent)
  - [x] BFS pathfinding for character movement (desk ↔ meeting room), deltaTime-based smooth interpolation
  - [x] Off-screen optimization: agents outside viewport `visible=false` + position-only update every 4 frames
- **Key Specs**:
  - Character anchor: (0.5, 1.0) bottom-center (tile coordinate alignment)
  - Each AgentSprite is independent Container: add to CharacterLayer
  - Reference pixel-agents-main state machine: IDLE/WALK/TYPE structure
  - Target 30fps+ with 12 agents simultaneously
- **Verification**: Agent character renders in idle state at desk, animation transitions on state change

---

### #23 — Agent-Character Binding & Zustand → PixiJS Bridge
- [x] **Status**: done
- **Blocked by**: #17, #22
- **Files**: `packages/client/src/stores/agentStore.ts` (new), `packages/client/src/stores/officeStore.ts` (new), `packages/client/src/features/office/engine/OfficeBridge.ts` (new)
- **Changes**:
  - [x] `agentStore.ts` — Zustand: agents Map, `fetchAgents()`, `updateAgent()`, `deleteAgent()`, `onAgentEvent()` (WebSocket handler placeholder)
  - [x] `officeStore.ts` — Zustand: PixiJS canvas-specific state. `initScene(layout)`, `moveCharacter(agentId, pos)`. Derived via useAgentStore.subscribe()
  - [x] `OfficeBridge.ts` — useAgentStore.subscribe() → direct AgentSprite manipulation in PixiJS. status change → animation transition, position update. Bridge is pure class (not React component)
  - [x] seq-based stale event filtering + requestAnimationFrame batched updates
- **Key Specs**:
  - 1:1 agent-character mapping: agentId → AgentSprite instance
  - Data flow: WebSocket → Zustand Store → Bridge → PixiJS
  - React declarative rendering fully separated from PixiJS imperative API
  - agent:status_changed → working(typing), idle(wander), offline(semi-transparent), meeting(move to meeting room)
- **Verification**: agentStore state change → canvas character animation auto-updates

---

### #24 — Chat Panel Basic UI
- [x] **Status**: done
- **Blocked by**: #19
- **Files**: `packages/client/src/features/chat/ChatPanel.tsx` (new), `packages/client/src/features/chat/MessageList.tsx` (new), `packages/client/src/features/chat/ChatInput.tsx` (new), `packages/client/src/stores/chatStore.ts` (new)
- **Changes**:
  - [x] `ChatPanel.tsx` — Toggle tabs for Direct Chat / Auto-Routed Chat mode. Direct: select agent → 1:1 conversation, Auto-Routed: secretary auto-assigns
  - [x] `MessageList.tsx` — Message bubble rendering (separate styles for user/agent/system), auto-scroll (pin to bottom, release when scrolling up), typing indicator "..."
  - [x] `ChatInput.tsx` — Text input + send button, Enter to send, Shift+Enter for newline
  - [x] `chatStore.ts` — Zustand: messages[], streamingMessages Map, `sendMessage()`, `loadHistory()`, `searchMessages()` placeholder
- **Key Specs**:
  - UI per sender_type: user(right-aligned, blue bg), agent(left, avatar+name), system(center, gray)
  - Direct Chat: channel='direct' + target_agent_id
  - Auto-Routed Chat: channel='general' → show Secretary routing result as system message
  - Streaming: chunk append via streamingMessages (WebSocket connection in Phase 2)
- **Verification**: Chat UI renders, mode switching works, message input/display works (local state)

---

## Testing

### #25 — Vitest + Playwright Test Environment Setup
- [x] **Status**: done
- **Blocked by**: #1
- **Files**: `vitest.config.ts` (new), `playwright.config.ts` (new), `packages/server/tests/` (new), `packages/client/tests/` (new)
- **Changes**:
  - [x] `vitest.config.ts` — workspaces config (server + client separated), coverage reporters (istanbul), 80% coverage target
  - [x] `playwright.config.ts` — baseURL localhost:3000, browsers: chromium + firefox, screenshot/video on failure
  - [x] Test utilities: DB reset helper (transaction rollback pattern), Fastify inject wrapper, fixture factories (agent, project, task, etc.)
  - [x] `npm run test` = `vitest run`, `npm run test:watch` = `vitest`, `npm run test:e2e` = `playwright test`
- **Key Specs**:
  - Server tests: API testing via Fastify inject() (no Supertest needed)
  - DB tests: start transaction before each test → rollback after (isolation)
  - Coverage targets: service logic (services/), routes (routes/). Exclude UI/rendering
  - E2E: critical flows only (login → main screen entry)
- **Verification**: `npm run test` runs, sample test passes, coverage report generated
