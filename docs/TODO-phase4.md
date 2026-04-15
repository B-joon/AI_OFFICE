# Phase 4: Agent Collaboration & Teams — TODO

> **Source**: `docs/architecture/09-implementation.md` Phase 4
> **Depends on**: Phase 2 fully completed (#26~#60)
> **References**: 03-agent-system.md, 02-runtime-orchestrator.md, 05-database.md, 06-api.md, 07-frontend-engine.md

---

## Team System

### #71 — Teams CRUD API + Disbanding/Succession Logic
- [ ] **Status**: pending
- **Files**: `packages/server/src/routes/teams.ts` (new), `packages/server/src/services/teamService.ts` (new)
- **Blocked by**: #26 (Fastify server), #9 (teams table)
- **Changes**:
  - [ ] `POST /api/teams` — Body: `{ name, projectId, leadAgentId, memberIds[] }`. INSERT teams + update agents.team_id + `team:created` WS. Validation: projectId exists + leadAgentId included in memberIds + member status != offline
  - [ ] `GET /api/teams`, `GET /api/teams/:id` — list (project filter) + detail (members, meeting schedule). `PATCH /api/teams/:id` — name, leadAgentId, meeting_schedule change + `team:updated` WS
  - [ ] `DELETE /api/teams/:id` — disbanding rules: all members idle/offline → immediate disbanding (agents.team_id SET NULL). working/meeting agents exist → `TEAM_HAS_ACTIVE_MEMBERS` error(409). Remove BullMQ repeat job + `team:disbanded` WS
  - [ ] `POST /api/teams/:id/members` + `DELETE /api/teams/:id/members/:agentId` — add/remove members. On add: status != offline validation. On remove: working/meeting agent blocked. `team:member_added`/`team:member_removed` WS
  - [ ] Lead succession logic — on lead deletion/offline: auto-promote highest skill level member (same level → earliest created_at). `succession_depth` +1. depth ≥ 3 → halt succession + status='leaderless' + user notification. Manual lead assignment → depth 0 reset
- **Key Specs**:
  - Teams status: `'active'` | `'leaderless'`
  - Succession chain max depth 3, halting condition: depth≥3 OR 0 active members OR all offline
  - On team disband: preserve meetings records (team_id SET NULL), remove meeting schedule (BullMQ repeat)
- **Verification**: POST teams → GET verify, lead deletion → auto succession verify, 3 consecutive successions → leaderless status verify

---

### #72 — Team Auto-Form Service (Optimal Team Suggestion Based on Project)
- [ ] **Status**: pending
- **Files**: `packages/server/src/services/teamAutoFormService.ts` (new)
- **Blocked by**: #71 (Teams CRUD), #34 (LLM call)
- **Changes**:
  - [ ] `POST /api/teams/auto-form?projectId=` — returns suggestion only, does not create. Response: `{ suggestedName, suggestedLead: { agentId, reason }, suggestedMembers: [{ agentId, role, reason }] }`
  - [ ] Secretary LLM(Haiku) role extraction prompt — analyze project description → required roles JSON array `{ roles: [{ role, reason }] }`. Zod validation. Allowed roles: developer, designer, planner, reviewer, researcher, custom
  - [ ] Role-based candidate agent selection — status != offline, team_id IS NULL priority, highest skill level priority. Same level → highest proficiency sum → earliest created_at. Lead selection: Planner first, otherwise highest level agent
  - [ ] Team size limits — minimum 2, maximum 5. Insufficient available agents → shortage role notice + custom agent creation suggestion message
- **Key Specs**:
  - API: `POST /api/teams/auto-form?projectId=` → suggestion JSON (not creation)
  - User confirms suggestion then uses `POST /api/teams` for actual creation
  - Secretary LLM prompt: "Project analysis expert" system prompt + role extraction JSON format
- **Verification**: "E-Commerce App" project → developer, designer, planner, reviewer role suggestion verify. Insufficient available agents → shortage notice verify

---

### #73 — Team Lead Task Distribution Service
- [ ] **Status**: pending
- **Files**: `packages/server/src/services/teamLeadService.ts` (new)
- **Blocked by**: #71 (Teams CRUD), #38 (task system)
- **Changes**:
  - [ ] `distributeTask(teamId, task)` — team lead distributes task to members. Distribution algorithm: per-member role suitability + current workload + skill proficiency based matching (reuse agent matcher #44 scoring)
  - [ ] Auto sub-task decomposition — lead agent LLM call to decompose complex tasks into sub-tasks. Auto-assign suitable member per sub-task. Depth limit: allowed depth per lead agent's level
  - [ ] Member-to-member help requests — ability to request help from other members during task execution. Request → delivered as chat message + dashboard notification. Idle helper: immediate support, working helper: after current task completion
  - [ ] leaderless team handling — status='leaderless' → block task distribution + user notification for lead assignment request
- **Key Specs**:
  - Distribution score: reuse agent matcher formula (`skill×0.5 + workload×0.3 + availability×0.2`)
  - Task distribution blocked when lead absent (leaderless guard)
  - Member help request recorded as chat metadata `{ type: 'help_request', fromAgentId, toAgentId }`
- **Verification**: assign task to team → lead distributes to suitable member verify. Complex task → sub-task decomposition + per-member assignment verify

---

## Meeting System

### #74 — Meeting CRUD API + Room Assignment
- [ ] **Status**: pending
- **Files**: `packages/server/src/routes/meetings.ts` (new), `packages/server/src/services/meetingService.ts` (new)
- **Blocked by**: #26 (Fastify), #11 (meetings table), #71 (Teams)
- **Changes**:
  - [ ] `POST /api/meetings` — Body: `{ type, projectId, teamId?, agenda, participantIds[], maxRounds? }`. Validation: participantIds minimum 2, no offline agents, participants > room capacity not allowed. facilitator: teamId specified → team lead, unspecified → participantIds[0]
  - [ ] `GET /api/meetings?projectId=&type=&status=` (pagination offset, default 20, max 100). `GET /api/meetings/:id` — detail (transcript, decisions, actionItems). `GET /api/meetings/:id/transcript` — speech record query
  - [ ] `POST /api/meetings/:id/start` — auto room assignment: `SELECT id FROM meeting_rooms WHERE id NOT IN (SELECT room_id FROM meetings WHERE status IN ('scheduled','in_progress') AND room_id IS NOT NULL) ORDER BY id ASC LIMIT 1`. Assignment success → status='in_progress' + participant agents status→'meeting' + `meeting:started` WS
  - [ ] Room wait queue — all rooms occupied → room_id=NULL + status='scheduled' maintained + `meeting:waiting` WS `{ queuePosition, estimatedWaitMs }`. Wait order: user manual trigger first → created_at FIFO. Max wait 15 minutes → exceeded → cancelled + user notification
  - [ ] `POST /api/meetings/:id/cancel` — status→'cancelled' + participant agents idle return + `meeting:cancelled` WS
- **Key Specs**:
  - Default 2 meeting rooms (office-layout.json), max capacity 6 people/room
  - Room assignment SQL: lowest ID empty room first
  - Wait timeout 15 minutes → cancelled + "async task conversion" option suggestion
- **Verification**: meeting creation → room assignment verify. 2 simultaneous meetings → 3rd meeting wait queue verify. 15 min exceeded → cancelled verify

---

### #75 — Meeting Execution Engine (Multi-turn Free Discussion)
- [ ] **Status**: pending
- **Files**: `packages/server/src/services/meetingExecutionService.ts` (new)
- **Blocked by**: #74 (Meeting CRUD), #33 (LLM call service)
- **Changes**:
  - [ ] Round execution flow — [Opening] facilitator LLM call with agenda+background → [Round 1~N] participant order random shuffle, each agent individual LLM call with own 3-layer system prompt + all previous utterances as context → [Closing] facilitator generates summary+decisions+action items
  - [ ] Transcript saving — INSERT meeting_transcripts per utterance (meeting_id, agent_id, round, content, utterance_type, reply_to, token_count). Realtime `meeting:utterance` WS event publish. utterance_type: agree/disagree/supplement/question/propose/summarize
  - [ ] Meeting type-based model/rounds — Stand-up: Haiku, max 2 rounds. Peer Review: Sonnet, max 4. Brainstorm: Sonnet/GPT-4o, max 5. Retrospective: Sonnet, max 3
  - [ ] Offline handling — regular participant offline → exclude from remaining rounds + system utterance in transcript. Facilitator offline → highest skill member temporary succession → close in current round. All participants offline → immediate cancelled. Fewer than 2 participants → early termination (facilitator summary then completed)
  - [ ] Closing handling — max_rounds reached → forced facilitator close. Update meetings.summary, decisions(JSONB), action_items(JSONB), token_usage(JSONB), actual_rounds, ended_at. Participant agents status→'idle' + `meeting:ended` WS
- **Key Specs**:
  - Each agent utterance: own role/personality prompt (Layer 1+2+3) + all previous utterances context
  - Utterance order: random shuffle per round (bias prevention)
  - `meeting:utterance` content max 10,000 chars (controlled by LLM max_tokens)
  - Agent LLM calls during meeting: streaming OFF (background task)
- **Verification**: 3-participant Stand-up → 2 rounds → summary generation verify. Facilitator offline → temporary succession → close verify

---

### #76 — Meeting Transcript Token Management (Compression + Forced Termination)
- [ ] **Status**: pending
- **Files**: `packages/server/src/services/meetingTranscriptManager.ts` (new)
- **Blocked by**: #75 (Meeting execution engine)
- **Changes**:
  - [ ] Token accumulation tracking — record token_count with tiktoken approximation on utterance save. Cumulative sum against model context window threshold (50% → compression, 70% → forced termination)
  - [ ] Compression algorithm — keep recent 2 rounds verbatim, batch previous rounds in groups of 2 for summary LLM call. Summary model: Stand-up/Retrospective → Haiku, Peer Review/Brainstorm → Sonnet. Mid-round excess → compress after current round before next round
  - [ ] Summary failure fallback — 1st: same model retry (2s backoff). 2nd: Haiku downgrade. Final: keep verbatim + trigger forced termination + record `summary_failed` marker + Pino warning log
  - [ ] Post-compression re-validation — still exceeds 70% after compression → facilitator closing utterance → meeting termination
- **Key Specs**:
  - Threshold: transcript > model context 50% → compress, > 70% → forced termination
  - Preserved rounds: always keep recent 2 rounds verbatim
  - Summary prompt: "Summarize key arguments, agreements, unresolved issues in 3-5 sentences. Preserve each participant's main position"
  - Compression result saved: `{ type: 'summary', rounds: [1,2], content, originalTokens, compressedTokens }`
- **Verification**: 5-round Brainstorm transcript exceeds 50% → auto compression → recent 2 rounds verbatim verify. Post-compression 70% exceeded → forced termination verify

---

### #77 — Meeting Result Processing + Chat/Task History Posting
- [ ] **Status**: pending
- **Files**: `packages/server/src/services/meetingResultService.ts` (new)
- **Blocked by**: #75 (Meeting execution engine), #36 (chat service)
- **Changes**:
  - [ ] Chat posting — on meeting end: auto-post meetings.summary to project General Chat as system message. sender_type='system', metadata: `{ meetingId, type, decisions[] }`. `chat:new_message` WS
  - [ ] ActionItems → task creation — iterate meetings.action_items array: INSERT each item to tasks table (title=task, assigned_agent_id=assignee, status='pending', created_by='agent'). Create as independent tasks without dependencies. `task:created` WS
  - [ ] Meeting history recording — record `meeting_completed` event in task_events (data: `{ meetingId, type, summary, decisionCount, actionItemCount }`). Add meeting reference to related task history
  - [ ] Retrospective special handling — Retrospective meeting auto-triggered on project completion → post "Project Retrospective Summary" to project chat + preserve improvements as reference for next project
- **Key Specs**:
  - Chat post message format: `"[Meeting Result — {type}] {summary}\nDecisions: {decisions.join('\n')}"`
  - ActionItem task creation: complexity='simple', depth=0, parentTaskId=null
  - `meeting:ended` WS payload: `{ meetingId, summary, decisions[], actionItems[] }` — full data retrieved via REST API (payload is summary only)
- **Verification**: meeting end → summary posted to chat verify. 3 ActionItems → 3 tasks created verify

---

### #78 — Meeting Auto Scheduling (BullMQ cron)
- [ ] **Status**: pending
- **Files**: `packages/server/src/workers/meetingSchedulerWorker.ts` (new)
- **Blocked by**: #74 (Meeting CRUD), #29 (BullMQ queue setup)
- **Changes**:
  - [ ] Stand-up cron — register BullMQ repeat job with cron expression for teams with meeting_schedule.standUp.enabled=true. Pass meeting_schedule.timezone to repeat.tz. On trigger: all team members participate, facilitator=lead
  - [ ] Retrospective cron — trigger='weekly' → cron-based repeat job. trigger='project_completed' → auto-trigger on project status→completed. trigger='manual' → no schedule
  - [ ] Auto trigger conditions — Peer Review: task.complexity='complex' AND on task completion → auto-create 2-person meeting (worker + Reviewer role agent). Brainstorm: on pipeline Step 1(ideas) or Step 3(planning) start → auto-create full team meeting
  - [ ] Paused project check — on cron trigger: project.status='paused' → block meeting start (keep scheduled), record 'meeting_skipped_paused' in task_events, recheck on next cron cycle. On active return → auto start
  - [ ] Team disbanding cleanup — on team DELETE: remove all BullMQ repeat jobs for that team (`queue.removeRepeatableByKey()`)
- **Key Specs**:
  - Use BullMQ `meeting-scheduler` queue (created in Phase 2 #29)
  - cron examples: Stand-up `"0 9 * * 1-5"` (weekdays 09:00), Retrospective `"0 17 * * 5"` (Friday 17:00)
  - Auto-triggered meetings: scheduled_at=null (immediate start), room assignment → start auto-proceeds
- **Verification**: Stand-up cron registration → meeting creation at specified time verify. Paused project → meeting skip verify. Team disband → repeat job removal verify

---

## Office Layout

### #79 — Office Layout Editor Mode + API
- [ ] **Status**: pending
- **Files**: `packages/server/src/routes/system.ts` (modify), `packages/server/src/services/officeLayoutService.ts` (new), `packages/client/src/features/office/OfficeEditor.tsx` (new)
- **Blocked by**: #16 (office layout JSON), #55 (2D canvas)
- **Changes**:
  - [ ] `PATCH /api/system/office-layout` — Body: `{ desks: [...], meetingRooms: [...], walls: [...], furniture: [...] }`. Zod validation: desk ID unique, meeting room capacity ≥ 2, coordinates within gridSize range. Server memory cache update + office-layout.json file overwrite + `system:office_layout_changed` WS
  - [ ] Editor mode UI — editor overlay on PixiJS canvas: tile selection → furniture place/delete/rotate, desk add/remove, meeting room area designation. Reference pixel-agents-main editor pattern (tile painting, furniture drag & drop)
  - [ ] Editor mode toggle — [Edit] button in header or on canvas. Pause agent animations during editor mode. On save: PATCH API call + canvas re-render. On cancel: discard changes
  - [ ] Desk occupancy validation — on desk deletion: if agent bound to that desk → block ("Cannot delete desk with assigned agent"). Desk deletion possible after agent deletion
- **Key Specs**:
  - OfficeLayout interface: `{ tileSize, version, gridSize, desks[], meetingRooms[], walls[], furniture[] }`
  - Run texture GC in editor mode (`app.renderer.textureGC.run()`) — clear unused textures on mode switch
  - Default layout: 12 desks, 2 meeting rooms (capacity 6)
- **Verification**: editor mode → add desk → save → new desk reflected on canvas verify. Delete occupied desk → blocked verify

---

### #80 — Office Layout Version Migration
- [ ] **Status**: pending
- **Files**: `packages/server/src/services/layoutMigrationService.ts` (new)
- **Blocked by**: #79 (Layout editor)
- **Changes**:
  - [ ] Migration chain — define `migrate_v1_to_v2()`, `migrate_v2_to_v3()` etc. sequential transformation functions. On server start: load office-layout.json → if version < CURRENT_LAYOUT_VERSION → auto-apply sequential migration
  - [ ] Backup — create `office-layout.v{N}.backup.json` before migration. On migration success: overwrite file with new version
  - [ ] Failure handling — on exception: ① restore from backup ② Pino error log "Office layout migration failed from v{N} to v{N+1}: {error}" ③ run with existing version without blocking server (graceful degradation) ④ emit `system:layout_migration_failed` event
  - [ ] Backwards compatibility — new fields must have default values. Existing layouts remain valid in new schema
- **Key Specs**:
  - Migration timing: server start → immediately after JSON load, before memory caching
  - Backup filename: `office-layout.v{oldVersion}.backup.json`
  - No server blocking on failure (graceful degradation)
- **Verification**: v1 layout file → server start → auto migration to v2 verify. Intentional failure → backup restore + warning log verify

---

## Frontend

### #81 — Team/Meeting Frontend Extension
- [ ] **Status**: pending
- **Files**: `packages/client/src/features/teams/` (new dir), `packages/client/src/features/meetings/` (new dir), `packages/client/src/stores/teamStore.ts` (modify), `packages/client/src/stores/meetingStore.ts` (modify)
- **Blocked by**: #49 (Zustand stores basic), #71 (Teams API), #74 (Meeting API)
- **Changes**:
  - [ ] teamStore extension — `createTeam(data)`, `updateTeam(id, data)`, `disbandTeam(id)`, `addMember(teamId, agentId)`, `removeMember(teamId, agentId)`, `autoFormTeam(projectId)`. Complete `team:*` WS event handlers (basic shell created in Phase 2)
  - [ ] meetingStore extension — `createMeeting(data)`, `startMeeting(id)`, `cancelMeeting(id)`, `fetchTranscript(id)`. `meeting:utterance` received → realtime transcript addition. `meeting:ended` → save summary/decisions
  - [ ] TeamManagement UI — `TeamList.tsx` (team list + create button), `TeamDetail.tsx` (member management, meeting schedule settings, disband), `AutoFormModal.tsx` (project select → suggestion display → confirm)
  - [ ] MeetingPanel UI — `MeetingList.tsx` (meeting list by project, status filter), `MeetingDetail.tsx` (realtime transcript rendered as chat, result card), `MeetingCreateModal.tsx` (type, participants, agenda input)
- **Key Specs**:
  - Realtime transcript rendering: `meeting:utterance` event → agent avatar + utterance content in chat bubble format
  - Auto-Form flow: project select → API call → display suggestion (editable) → "Create Team" button → POST /api/teams
  - Meeting schedule settings: dropdown "Daily 09:00" / "Every Friday 17:00" instead of cron expression → internally convert to cron
- **Verification**: team creation → list reflects, Auto-Form → suggestion display → team creation, in-progress meeting transcript realtime display

---

### #82 — Meeting 2D Visualization Extension
- [ ] **Status**: pending
- **Files**: `packages/client/src/features/office/MeetingAnimation.ts` (new), `packages/client/src/features/office/OfficeBridge.ts` (modify)
- **Blocked by**: #55 (2D canvas sync), #74 (Meeting system)
- **Changes**:
  - [ ] Room movement — `meeting:started` → BFS pathfinding for participant agents desk → meeting room movement animation. On room arrival: seat in order of MeetingRoom.seats array
  - [ ] Wait animation — `meeting:waiting` → waiting agents wait motion in front of meeting room (idle variant). Dashboard shows wait queue count
  - [ ] Visual effects during meeting — conversation speech bubble above seated agents (short text display on utterance). Facilitator displays special icon (mic/pointer)
  - [ ] Return animation — `meeting:ended` → BFS path for participant agents meeting room → own desk return. Transition to idle animation on return complete
  - [ ] `meeting:cancelled` → agents in meeting room immediately return to desk (fast movement)
- **Key Specs**:
  - BFS pathfinding: reuse pixel-agents-main pathfinding logic, walls tile obstacle avoidance
  - Seat assignment: in order of MeetingRoom.seats array (empty seats first)
  - Movement speed: 0.15s/tile walking (reuse existing constants)
  - Phase 2 #55 creates basic meeting:started/ended hooks → Phase 4 implements actual animation logic
- **Verification**: meeting start → character moves to meeting room + seats verify. Meeting end → desk return verify. Wait queue → wait motion verify

---

## Testing

### #83 — Phase 4 Unit Tests (Required 80%+ Coverage)
- [ ] **Status**: pending
- **Files**: `packages/server/src/__tests__/phase4/` (new dir)
- **Blocked by**: #71~#80 (Phase 4 full implementation)
- **Changes**:
  - [ ] Team tests — team creation/disbanding rules (working member blocked), lead succession chain (3 consecutive → leaderless), succession_depth reset, Auto-Form role extraction + candidate selection + lead selection
  - [ ] Meeting tests — room assignment (empty room first), wait queue FIFO + 15min timeout, round execution (utterance order shuffle, max_rounds termination), offline handling (exclude participant, facilitator succession, all offline → cancelled)
  - [ ] Transcript management tests — token threshold 50% compression trigger, recent 2 rounds verbatim preservation, summary failure fallback (retry → Haiku → verbatim), 70% forced termination
  - [ ] Layout migration tests — v1→v2 migration function, backup file creation, failure rollback + graceful degradation, backwards compatibility (new field defaults)
- **Key Specs**:
  - Test framework: Vitest
  - Coverage target: 80%+ (teamService, meetingService, meetingExecutionService, layoutMigrationService)
  - LLM call mock: meeting utterances + Auto-Form role extraction + summary compression
- **Verification**: `vitest run --coverage` → Phase 4 service files 80%+ coverage verify

---

### #84 — Phase 4 Integration Tests
- [ ] **Status**: pending
- **Files**: `packages/server/src/__tests__/integration/phase4/` (new dir)
- **Blocked by**: #83 (unit tests)
- **Changes**:
  - [ ] Team API integration — team creation → add member → lead deletion → auto succession → team disbanding full flow. Auto-Form → suggestion → team creation → project connection
  - [ ] Meeting API integration — meeting creation → room assignment → round execution → transcript save → result posting → chat message verify. 2 simultaneous meetings → 3rd wait queue → first ends → auto start
  - [ ] Scheduling integration — Stand-up cron registration → trigger → meeting auto-creation + start. Paused project → skip verify. Team disband → repeat job removal verify
  - [ ] Layout integration — PATCH office-layout → memory cache update + JSON file save + WS event. Server restart → migration auto-applied
- **Key Specs**:
  - Tests: Fastify inject + Drizzle (DB initialization fixture)
  - Meeting execution integration: simulate utterances with LLM mock, transcript accumulation + WS event reception verify
  - Core flow: team creation → meeting execution → result → task creation → agent status return E2E
- **Verification**: full integration test suite pass + core flow coverage

---

## Summary

| # | Item | Section |
|---|------|---------|
| 71 | Teams CRUD API + Disbanding/Succession | Team System |
| 72 | Team Auto-Form Service | Team System |
| 73 | Team Lead Task Distribution Service | Team System |
| 74 | Meeting CRUD API + Room Assignment | Meeting System |
| 75 | Meeting Execution Engine (Multi-turn Rounds) | Meeting System |
| 76 | Meeting Transcript Token Management | Meeting System |
| 77 | Meeting Result Processing + Chat/Task Posting | Meeting System |
| 78 | Meeting Auto Scheduling (BullMQ cron) | Meeting System |
| 79 | Office Layout Editor Mode + API | Office Layout |
| 80 | Office Layout Version Migration | Office Layout |
| 81 | Team/Meeting Frontend Extension | Frontend |
| 82 | Meeting 2D Visualization Extension | Frontend |
| 83 | Phase 4 Unit Tests | Testing |
| 84 | Phase 4 Integration Tests | Testing |
