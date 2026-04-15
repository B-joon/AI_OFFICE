# Phase 4 Implementation Prompt Guide

> Run `/clear` between rounds, then paste the corresponding prompt
> All runtime commands (npm install, build, test, etc.) must run inside Docker containers
> Phase 1 (#1~#25) + Phase 2 (#26~#60) + Phase 3 (#61~#70) must be fully completed

---

## Round 1 — #71, #79 (Teams CRUD + Layout Editor)

```
Implement #71, #79 from @docs/TODO-phase4.md in order.

Phase 2~3 completed state:
- Server infra: auth (JWT), API format (standard wrapper+AppError), WebSocket (broadcastEvent+gap recovery), BullMQ (6 queues+Worker)
- DB: schema.ts (16 tables — agents, teams, meetings, meeting_participants, etc. all)
- Agents: services/agent.ts (CRUD), services/agent-matcher.ts (scoring)
- Chat: services/chat.ts, routes/chat.ts
- Tasks: services/task.ts, routes/tasks.ts (state transitions+history)
- Frontend: MainLayout (3-panel), OfficeCanvas+engine (6 layers+AgentSprite+BFS), Zustand stores (agent/office/team/meeting)
- Phase 3: model router, Rate Limiter, prompt caching, Provider Health, Ollama, settings UI

Read these files first:
- packages/server/src/db/schema.ts (teams, agents tables — team_id, lead_agent_id, succession_depth columns)
- packages/server/src/routes/ (existing route patterns — auth middleware, Zod validation)
- packages/server/src/ws/event-emitter.ts (broadcastEvent signature)
- packages/server/src/config/office-layout.json (current layout structure)
- packages/client/src/features/office/OfficeCanvas.tsx (canvas structure — editor overlay insertion point)
- packages/client/src/features/office/engine/ (layer structure)

Order:
1. #71 Teams CRUD — routes/teams.ts + services/teamService.ts:
   - POST /api/teams: { name, projectId, leadAgentId, memberIds[] }. INSERT teams + agents.team_id update + team:created WS. Validation: projectId exists + leadAgentId ∈ memberIds + members status != offline
   - GET /api/teams (project filter), GET /api/teams/:id (with members+meeting schedule), PATCH /api/teams/:id (name, leadAgentId, meeting_schedule) + team:updated WS
   - DELETE /api/teams/:id: all members idle/offline → disband (agents.team_id=NULL). working/meeting present → 409 TEAM_HAS_ACTIVE_MEMBERS. Remove BullMQ repeat job + team:disbanded WS
   - POST /api/teams/:id/members + DELETE /api/teams/:id/members/:agentId: add requires status!=offline, remove blocks working/meeting. team:member_added/removed WS
   - Lead succession: lead deleted/offline → promote highest skill level member (same level → earliest creation date). succession_depth+1. depth≥3 → leaderless + user notification. Manual lead assignment → depth 0 reset

2. #79 Office Layout Editor — services/officeLayoutService.ts + routes/system.ts modification + OfficeEditor.tsx:
   - PATCH /api/system/office-layout: Zod validation (seat ID unique, meeting room capacity≥2, coordinates within gridSize range). Server memory cache refresh + JSON file overwrite + system:office_layout_changed WS
   - Editor mode UI: overlay on PixiJS canvas — tile select→furniture place/delete/rotate, seat add/remove, meeting room area designation
   - Editor toggle: [Edit] button, pause agent animations, save→PATCH+re-render, cancel→discard
   - Seat occupancy validation: block deletion of agent-bound seats

Rules:
- #71 and #79 are independent (server vs server+frontend)
- #71 Teams status: 'active' | 'leaderless'. On disband, meetings preserved (team_id SET NULL)
- #79 editor mode texture GC: app.renderer.textureGC.run()
- Verify each item's Verification criteria before moving on
- Runtime commands must run inside Docker only
```

---

## Round 2 — #72, #73, #80 (Auto-Form + Lead Distribution + Layout Migration)

```
Implement #72, #73, #80 from @docs/TODO-phase4.md.

Previous round (#71, #79) completed state:
- Teams CRUD: routes/teams.ts + services/teamService.ts (create/list/detail/update/disband/member add-remove/lead succession)
- Office Layout: services/officeLayoutService.ts (PATCH API + memory cache + JSON save), OfficeEditor.tsx (editor overlay + seat occupancy validation)

Read these files first:
- packages/server/src/services/teamService.ts (team query/member list — reused by Auto-Form)
- packages/server/src/services/agent-matcher.ts (scoring formula — skill×0.5+workload×0.3+availability×0.2)
- packages/server/src/services/llm.ts (callLlm — Auto-Form/subtask decomposition LLM calls)
- packages/server/src/services/task.ts (task create/assign API — subtask depth limit)
- packages/server/src/services/officeLayoutService.ts (layout load/save — migration insertion point)
- packages/server/src/config/office-layout.json (version field check)

Order:
1. #72 Team Auto-Form — services/teamAutoFormService.ts:
   - POST /api/teams/auto-form?projectId= → returns suggestion only (no creation). Response: { suggestedName, suggestedLead: { agentId, reason }, suggestedMembers: [{ agentId, role, reason }] }
   - Secretary LLM (Haiku) role extraction: project description → { roles: [{ role, reason }] } JSON. Zod validation. Allowed roles: developer, designer, planner, reviewer, researcher, custom
   - Candidate selection: status!=offline, team_id IS NULL preferred, highest skill level → proficiency sum → creation date. Lead: Planner preferred, else highest level
   - Team size: min 2, max 5. Insufficient → report missing roles + suggest custom creation

2. #73 Team Lead Task Distribution — services/teamLeadService.ts:
   - distributeTask(teamId, task): per-member role fit+workload+proficiency matching (reuse agent-matcher scoring)
   - Subtask decomposition: lead LLM call decomposes complex tasks→subtasks, auto-assign suitable members, apply depth limit
   - Member help request: chat metadata { type: 'help_request', fromAgentId, toAgentId }. idle→immediate, working→after completion
   - Leaderless guard: status='leaderless' → block distribution + lead assignment request notification

3. #80 Layout Version Migration — services/layoutMigrationService.ts:
   - Migration chain: migrate_v1_to_v2() etc. sequential transforms. On server start: load JSON→check version→auto apply
   - Backup: create office-layout.v{N}.backup.json before migration
   - Failure handling: restore backup + Pino error log + run with existing version without server block + system:layout_migration_failed event
   - Backward compatibility: new fields must have defaults

Rules:
- #72 user confirms suggestion then POST /api/teams for actual creation (2-step UX)
- #73 score: skill×0.5 + workload×0.3 + availability×0.2 (reuse agent-matcher)
- #80 migration timing: server start→JSON load→before memory caching
- Runtime commands must run inside Docker only
```

---

## Round 3 — #74 (Meeting CRUD + Room Assignment)

```
Implement #74 from @docs/TODO-phase4.md.

Previous round completed state:
- Teams CRUD: routes/teams.ts + services/teamService.ts (CRUD+disband+succession)
- Auto-Form: services/teamAutoFormService.ts (role extraction+candidate selection+suggestion)
- Lead distribution: services/teamLeadService.ts (scoring+subtasks+help requests)
- Layout editor: services/officeLayoutService.ts + OfficeEditor.tsx
- Layout migration: services/layoutMigrationService.ts (chain+backup+failure handling)

Read these files first:
- packages/server/src/db/schema.ts (meetings, meeting_participants, meeting_transcripts table structures)
- packages/server/src/services/teamService.ts (team query — facilitator=lead check)
- packages/server/src/services/agent.ts (agent status update — status→'meeting')
- packages/server/src/config/office-layout.json (meetingRooms array — capacity, seats)
- packages/server/src/ws/event-emitter.ts (WS event patterns)
- packages/server/src/routes/ (route registration patterns)

Tasks:
- #74 Meeting CRUD + Room Assignment — routes/meetings.ts + services/meetingService.ts:
  - POST /api/meetings: { type, projectId, teamId?, agenda, participantIds[], maxRounds? }. Validation: participantIds min 2, offline agents blocked, participants > capacity blocked. Facilitator: teamId→team lead, unspecified→participantIds[0]
  - GET /api/meetings?projectId=&type=&status= (offset pagination default 20 max 100). GET /api/meetings/:id (transcript+decisions+actionItems). GET /api/meetings/:id/transcript (utterance records)
  - POST /api/meetings/:id/start: room assignment SQL — SELECT id FROM meeting_rooms WHERE id NOT IN (SELECT room_id FROM meetings WHERE status IN ('scheduled','in_progress') AND room_id IS NOT NULL) ORDER BY id ASC LIMIT 1. Success → status='in_progress' + agents status→'meeting' + meeting:started WS
  - Waiting queue: all rooms occupied → room_id=NULL + stay scheduled + meeting:waiting WS { queuePosition, estimatedWaitMs }. Order: manual trigger first→created_at FIFO. Max 15min wait→cancelled + notification
  - POST /api/meetings/:id/cancel: status→cancelled + agents idle restore + meeting:cancelled WS

Rules:
- Default 2 meeting rooms (office-layout.json), capacity 6/room
- Wait timeout 15min: BullMQ delayed job or setInterval check
- Meeting types: 'standup' | 'peer_review' | 'brainstorm' | 'retrospective'
- This item is a solo round — heavy content so handled alone
- Runtime commands must run inside Docker only
```

---

## Round 4 — #75, #78 (Meeting Execution Engine + Auto Scheduling)

```
Implement #75, #78 from @docs/TODO-phase4.md.

Previous round (#74) completed state:
- Meeting CRUD: routes/meetings.ts + services/meetingService.ts (create/list/detail/start/cancel/room assignment/waiting queue)
- Teams complete: teamService, teamAutoFormService, teamLeadService
- Layout: officeLayoutService + layoutMigrationService + OfficeEditor

Read these files first:
- packages/server/src/services/meetingService.ts (meeting create/start — execution engine integration point)
- packages/server/src/services/llm.ts (callLlm — meeting utterance LLM calls)
- packages/server/src/services/prompt-builder.ts (buildSystemPrompt — per-agent 3-layer prompts)
- packages/server/src/db/schema.ts (meeting_transcripts — column check)
- packages/server/src/queues/ (existing queue/worker patterns — meeting-scheduler queue)
- packages/server/src/services/teamService.ts (team query — cron schedule field)

Order:
1. #75 Meeting Execution Engine — services/meetingExecutionService.ts:
   - Round flow: [Opening] facilitator agenda+background LLM → [R1~N] participants random shuffle, each agent 3-layer prompt+all previous utterances for individual LLM → [Closing] facilitator summary+decisions+action items
   - Transcript save: per utterance INSERT meeting_transcripts (meeting_id, agent_id, round, content, utterance_type, reply_to, token_count) + meeting:utterance WS. utterance_type: agree/disagree/supplement/question/propose/summarize
   - Type-specific model/rounds: Stand-up Haiku max 2, Peer Review Sonnet max 4, Brainstorm Sonnet/GPT-4o max 5, Retrospective Sonnet max 3
   - Offline handling: participant offline→exclude+system utterance. Facilitator offline→highest skill succession→closing. All offline→cancelled. <2 remaining→early termination
   - Termination: max_rounds→facilitator forced closing. Update summary/decisions/action_items/token_usage/actual_rounds/ended_at. Agents→idle + meeting:ended WS

2. #78 Meeting Auto Scheduling — workers/meetingSchedulerWorker.ts:
   - Stand-up cron: teams.meeting_schedule.standUp.enabled=true → BullMQ repeat job (repeat.tz=timezone). Trigger→all team members participate, facilitator=lead
   - Retrospective cron: trigger='weekly'→repeat job. trigger='project_completed'→auto on project completed transition. trigger='manual'→no schedule
   - Auto triggers: Peer Review→task.complexity='complex' completion triggers 2-person meeting. Brainstorm→pipeline Step 1/3 triggers full team meeting
   - Paused projects: cron trigger while paused→block (stay scheduled)+record meeting_skipped_paused. Active resume→auto start
   - Team disband cleanup: on DELETE, queue.removeRepeatableByKey() removes all repeat jobs

Rules:
- #75 utterance order: random shuffle per round (bias prevention)
- #75 meeting LLM calls: streaming OFF (background)
- #75 meeting:utterance content max 10,000 chars (controlled via max_tokens)
- #78 BullMQ meeting-scheduler queue (created in Phase 2 #29)
- #78 cron examples: Stand-up "0 9 * * 1-5", Retrospective "0 17 * * 5"
- Runtime commands must run inside Docker only
```

---

## Round 5 — #76, #77 (Transcript Token Management + Result Processing)

```
Implement #76, #77 from @docs/TODO-phase4.md.

Previous round (#75, #78) completed state:
- Meeting execution engine: services/meetingExecutionService.ts (round flow, transcript save, type-specific models, offline handling, termination)
- Meeting scheduling: workers/meetingSchedulerWorker.ts (Stand-up/Retrospective cron, auto triggers, paused check)
- Meeting CRUD: routes/meetings.ts + services/meetingService.ts
- Teams complete: teamService + teamAutoFormService + teamLeadService

Read these files first:
- packages/server/src/services/meetingExecutionService.ts (execution flow — compression insertion point, result processing integration at termination)
- packages/server/src/db/schema.ts (meeting_transcripts, chat_messages, tasks, task_events tables)
- packages/server/src/services/llm.ts (callLlm — summary compression LLM call)
- packages/server/src/services/chat.ts (chat message creation — meeting result posting)
- packages/server/src/services/task.ts (task creation — ActionItems→tasks)

Order:
1. #76 Transcript Token Management — services/meetingTranscriptManager.ts:
   - Token tracking: count tokens on utterance save (tiktoken approximation). Cumulative sum vs model context window: 50%→compress, 70%→force terminate
   - Compression: keep last 2 rounds raw, bundle prior rounds in pairs for summary LLM. Model: Stand-up/Retro→Haiku, Review/Brainstorm→Sonnet. Mid-round exceed→complete current then compress
   - Summary failure fallback: 1st retry same model (2s), 2nd Haiku downgrade, final keep raw+force terminate+summary_failed marker+Pino warning
   - Post-compression recheck: >70%→facilitator closing→terminate

2. #77 Meeting Result Processing — services/meetingResultService.ts:
   - Chat posting: meetings.summary → project General Chat system message. sender_type='system', metadata: { meetingId, type, decisions[] }. chat:new_message WS
   - ActionItems→tasks: action_items array→tasks INSERT (title, assigned_agent_id, status='pending', created_by='agent', complexity='simple', depth=0). task:created WS
   - Meeting history: task_events 'meeting_completed' event (data: { meetingId, type, summary, decisionCount, actionItemCount })
   - Retrospective special: on project completion auto → post "Project retrospective summary" + preserve improvements

Rules:
- #76 always preserve last 2 rounds raw
- #76 summary prompt: "Summarize key arguments, agreements, and unresolved issues in 3-5 sentences. Preserve each participant's main positions"
- #76 compression result: { type: 'summary', rounds: [1,2], content, originalTokens, compressedTokens }
- #77 chat format: "[Meeting Result — {type}] {summary}\nDecisions: {decisions}"
- #77 meeting:ended WS payload is summary only (full→REST API)
- Runtime commands must run inside Docker only
```

---

## Round 6 — #81, #82 (Team/Meeting Frontend + 2D Visualization)

```
Implement #81, #82 from @docs/TODO-phase4.md.

Previous round completed state:
- Full server (#71~#80): Teams CRUD+succession+Auto-Form+Lead distribution, Meeting CRUD+execution engine+Transcript management+result processing+scheduling, Layout editor+migration
- Frontend: Phase 2 basic store shells (teamStore, meetingStore), OfficeCanvas+engine (6 layers+AgentSprite+BFS), OfficeBridge (meeting:started/ended basic hooks)

Read these files first:
- packages/client/src/stores/teamStore.ts (Phase 2 basic shell — extension point)
- packages/client/src/stores/meetingStore.ts (Phase 2 basic shell — extension point)
- packages/client/src/lib/ws-handler.ts (WS events→store dispatch — add team:*/meeting:* handlers)
- packages/client/src/lib/api.ts (API fetch wrapper)
- packages/client/src/features/office/OfficeBridge.ts (meeting:started/ended basic hooks → animation implementation)
- packages/client/src/features/office/engine/ (CharacterLayer, AgentSprite — movement animations)
- packages/client/src/app/MainLayout.tsx (panel structure — team/meeting UI insertion point)
- packages/shared/src/types.ts (Team, Meeting types)

Order:
1. #81 Team/Meeting Frontend — features/teams/ + features/meetings/ + store extensions:
   - teamStore extension: createTeam, updateTeam, disbandTeam, addMember, removeMember, autoFormTeam. Complete team:* WS handlers
   - meetingStore extension: createMeeting, startMeeting, cancelMeeting, fetchTranscript. meeting:utterance→real-time transcript. meeting:ended→summary/decisions
   - TeamManagement: TeamList.tsx (list+create), TeamDetail.tsx (member management+schedule+disband), AutoFormModal.tsx (project→suggestion→confirm)
   - MeetingPanel: MeetingList.tsx (per-project+status filter), MeetingDetail.tsx (real-time transcript chat bubbles), MeetingCreateModal.tsx (type+participants+agenda)

2. #82 Meeting 2D Visualization — MeetingAnimation.ts + OfficeBridge.ts modification:
   - Room movement: meeting:started → BFS path desk→meeting room, MeetingRoom.seats ordered seating
   - Waiting: meeting:waiting → waiting motion in front of room + dashboard count
   - During meeting: seated agents speech bubbles (text on utterance), facilitator special icon
   - Return: meeting:ended → BFS meeting room→desk, idle transition
   - Cancel: meeting:cancelled → immediate desk return (fast movement)

Rules:
- #81 transcript real-time: meeting:utterance → chat bubbles (agent avatar+utterance)
- #81 Auto-Form flow: select project→API→suggestion(editable)→"Create Team"→POST /api/teams
- #81 meeting schedule: dropdowns "Daily 09:00"/"Weekly Friday 17:00"→cron conversion instead of raw cron
- #82 BFS pathfinding: reuse pixel-agents-main logic, walls obstacle avoidance
- #82 movement speed: 0.15s/tile (existing constant)
- Runtime commands must run inside Docker only
```

---

## Round 7 — #83, #84 (Unit Tests + Integration Tests)

```
Implement #83, #84 from @docs/TODO-phase4.md.

Previous round completed state:
- Phase 4 server (#71~#78): Teams complete (CRUD+succession+Auto-Form+Lead distribution), Meeting complete (CRUD+execution engine+Transcript management+result processing+scheduling)
- Phase 4 layout (#79~#80): editor mode+API+version migration
- Phase 4 frontend (#81~#82): Team/Meeting UI + 2D visualization extension

Read these files first:
- packages/server/src/services/teamService.ts (test target — CRUD+succession)
- packages/server/src/services/teamAutoFormService.ts (test target — role extraction+candidates)
- packages/server/src/services/meetingService.ts (test target — room assignment+waiting queue)
- packages/server/src/services/meetingExecutionService.ts (test target — rounds+offline)
- packages/server/src/services/meetingTranscriptManager.ts (test target — compression+force terminate)
- packages/server/src/services/layoutMigrationService.ts (test target — migration+rollback)
- packages/server/tests/ (existing test structure — Phase 2/3 utilities)
- vitest.config.ts (test configuration)

Order:
1. #83 Unit tests (80%+ coverage) — packages/server/tests/unit/phase4/:
   - team.test.ts: create/disband rules (block working members), lead succession chain (3 consecutive→leaderless), succession_depth reset, Auto-Form role extraction+candidate selection+lead selection
   - meeting.test.ts: room assignment (empty room priority), waiting queue FIFO+15min timeout, round progression (utterance shuffle, max_rounds termination), offline handling (participant exclude, facilitator succession, all→cancelled)
   - transcript.test.ts: 50% compression trigger, last 2 rounds raw preservation, summary failure fallback (retry→Haiku→raw), 70% force termination
   - layout-migration.test.ts: v1→v2 conversion, backup file creation, failure→rollback+degraded operation, backward compat (new field defaults)

2. #84 Integration tests — packages/server/tests/integration/phase4/:
   - team-api.test.ts: team create→add member→delete lead→auto succession→disband. Auto-Form→suggestion→create→project link
   - meeting-api.test.ts: meeting create→room assign→round execute→transcript save→result post→chat verify. 2 concurrent→3rd waits→1st ends→auto start
   - scheduling.test.ts: Stand-up cron register→trigger→auto meeting create+start. Paused→skip. Team disband→repeat job removal
   - layout-api.test.ts: PATCH office-layout→cache refresh+JSON save+WS. Server restart→migration auto apply

Rules:
- Complete #83 first then #84 (integration tests build on unit tests)
- Coverage target: 80%+ (teamService, meetingService, meetingExecutionService, layoutMigrationService)
- LLM mock: meeting utterances + Auto-Form role extraction + summary compression
- Redis mock: ioredis-mock or testcontainers
- Fastify inject-based API tests + Drizzle DB init fixtures
- Core E2E: team create→meeting execute→result→task create→agent idle return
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
| 1 | #71, #79 | Teams CRUD + Layout Editor | 2 |
| 2 | #72, #73, #80 | Auto-Form + Lead Distribution + Layout Migration | 3 |
| 3 | #74 | Meeting CRUD + Room Assignment | 1 |
| 4 | #75, #78 | Meeting Execution Engine + Auto Scheduling | 2 |
| 5 | #76, #77 | Transcript Management + Result Processing | 2 |
| 6 | #81, #82 | Frontend + 2D Visualization | 2 |
| 7 | #83, #84 | Unit + Integration Tests | 2 |
| **Total** | | | **14** |
