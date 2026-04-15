# Phase 5 Implementation Prompt Guide

> Run `/clear` between rounds, then paste the corresponding prompt
> All runtime commands (npm install, build, test, etc.) must run inside Docker containers
> Phase 1 (#1~#25) + Phase 2 (#26~#60) + Phase 3 (#61~#70) + Phase 4 (#71~#84) must be fully completed

---

## Round 1 — #85, #89 (SkillService + AgentStats)

```
Implement #85, #89 from @docs/TODO-phase5.md in order.

Phase 1~4 completed state:
- Server infra: auth (JWT), API format (standard wrapper+AppError), WebSocket (broadcastEvent+gap recovery), BullMQ (6 queues+Worker)
- DB: schema.ts (16 tables — agents, skills, tasks, task_events, meetings, meeting_participants, etc. all)
- Services: agent.ts, agent-matcher.ts, chat.ts, task.ts (state transitions+history), llm.ts (callLlm+3-layer prompts), project.ts
- Phase 3: model router, Rate Limiter, prompt caching, Provider Health, Ollama
- Phase 4: Teams complete (CRUD+succession+Auto-Form+Lead distribution), Meeting complete (CRUD+execution engine+Transcript+result processing+scheduling), Layout (editor+migration)
- Frontend: MainLayout (3-panel), OfficeCanvas+engine (6 layers+AgentSprite+BFS), Zustand stores, Team/Meeting UI

Read these files first:
- packages/server/src/db/schema.ts (skills table — level, proficiency, total_tasks, approved_tasks columns)
- packages/server/src/services/task.ts (task approve/reject API — approve/reject endpoints)
- packages/server/src/routes/tasks.ts (POST /api/tasks/:id/approve, /reject handlers)
- packages/server/src/routes/agents.ts (existing agent routes — stats endpoint addition point)
- packages/server/src/ws/event-emitter.ts (WS event patterns)
- packages/server/src/services/ (existing service structure overview)

Order:
1. #85 SkillService — services/skillService.ts (new):
   - updateProficiency(agentId, skillType, approved): approved Δ_up = max(1, floor(base × penalty)), base=5, penalty: B=1.0→+5, I=0.7→+3, A=0.4→+2, E=0.2→+1. Rejected Δ_down=3 fixed. proficiency clamped 0~100
   - checkLevelUp(agentId, skillType): B→I (10+ tasks, 60%+), I→A (30+ tasks, 75%+), A→E (100+ tasks, 85%+). On meet → skills.level update + proficiency 0 reset + level_up_at=now()
   - recordLearningEvent(agentId, skillType, taskId, prevLevel, newLevel): task_events 'level_up' record + agent:skill_level_up WS event
   - Task approve/reject API integration — on approve: updateProficiency(true) + checkLevelUp(), on reject: updateProficiency(false)

2. #89 AgentStats — services/agentStatsService.ts (new) + routes/agents.ts (modify):
   - computeAgentStats(agentId): real-time aggregation from tasks, task_events, skills tables. taskThroughput (7 days), qualityScore (AVG approved/total×100), avgResponseTime (assigned→started seconds), errorRate (7-day failed ratio), collaborationScore (meeting participation×team contribution), skillGrowthRate (30-day level_up count), totalTasksCompleted, activeSince
   - GET /api/agents/:id/stats — return computeAgentStats() result
   - Bootstrap API lightweight version — agents[] includes only taskThroughput, qualityScore

Rules:
- #85 and #89 are independent (skills-based vs tasks/events-based)
- #85 proficiency: in-level progress, reset on level-up, not included in level-up criteria (matching only)
- #85 No Decay: no decrease from inactivity. No demotion from declining feedback ratio
- #89 no separate DB table — real-time aggregation, no caching
- #89 collaborationScore: (participated meetings / team total meetings) × (team completed task contribution ratio), last 7 days
- Verify each item's Verification criteria before moving on
- Runtime commands must run inside Docker only
```

---

## Round 2 — #90 (Pipeline Engine 9 Stages)

```
Implement #90 from @docs/TODO-phase5.md.

Previous round (#85, #89) completed state:
- SkillService: services/skillService.ts (proficiency increase/decrease, level-up check, learning events, task approve/reject integration)
- AgentStats: services/agentStatsService.ts (real-time aggregation), GET /api/agents/:id/stats

Read these files first:
- packages/server/src/db/schema.ts (projects table — pipeline_step, pipeline_step_status columns)
- packages/server/src/services/task.ts (task state transition matrix — completed/failed transitions)
- packages/server/src/services/llm.ts (callLlm — agent routing calls)
- packages/server/src/services/chat.ts (secretary routing — Secretary matching)
- packages/server/src/routes/projects.ts (project CRUD — PATCH extension point)
- packages/server/src/ws/event-emitter.ts (WS event patterns)

Tasks:
- #90 Pipeline Engine — services/pipelineService.ts (new):
  - advancePipeline(projectId): current step status=approved → advance to next step. pipeline_step++ + pipeline_step_status='in_progress'. Step 9 approved → project.status='completed' + auto trigger Retrospective meeting
  - Step type branching:
    · APPROVAL_GATE (Step 1,2,3,7): user approval required, pending_approval → approved/revision_requested
    · AUTO_PROCEED (Step 4,5,6): auto verify completion conditions → approved
    · MANUAL_STEP (Step 8,9): generate guide then pending_approval, evidence submission required
  - triggerPipelineStep(projectId, step): auto-route responsible agent on each step start. Step 1,2→Researcher, Step 3→Planner, Step 4→Developer, Step 5,6→Reviewer, Step 7→Planner+Designer, Step 8,9→guide generation only
  - Revision loop: on revision_requested, rework with feedback included. No hard limit, stepped notifications at 5/10/15+ iterations. Show cumulative cost
  - project:pipeline_changed WS event (on step, stepStatus changes)

Rules:
- Sequential execution mandatory (no parallel)
- AUTO_PROCEED completion check: all subtasks completed + verification gate passed (build/lint/test)
- Step 8,9 guide: text generation with step-by-step procedures, commands, checklists
- Auto pause on 100% budget (infinite loop prevention)
- This item is a solo round — heavy content so handled alone
- Runtime commands must run inside Docker only
```

---

## Round 3 — #86, #87 (Learning Triggers + Autonomy Scope)

```
Implement #86, #87 from @docs/TODO-phase5.md.

Previous round (#90) completed state:
- SkillService: services/skillService.ts (proficiency increase/decrease, level-up check, learning events, task approve/reject integration)
- AgentStats: services/agentStatsService.ts (real-time aggregation + API)
- PipelineService: services/pipelineService.ts (9-stage sequential execution, APPROVAL_GATE/AUTO_PROCEED/MANUAL_STEP branching, Revision loop)

Read these files first:
- packages/server/src/services/skillService.ts (updateProficiency, checkLevelUp — trigger integration points)
- packages/server/src/services/meetingResultService.ts (meeting end — cross-learning insertion point)
- packages/server/src/services/task.ts (task complete/fail flow — learning trigger insertion point, subtask depth limit)
- packages/server/src/services/agent-matcher.ts (scoring — autonomy scope reference)
- packages/server/src/db/schema.ts (skills, task_events table structures)

Order:
1. #86 Learning Trigger Integration — services/skillService.ts (modify) + services/meetingResultService.ts (modify):
   - Task completion trigger: on task completed, auto-determine related skill type (task keyword-based) + updateProficiency(). Secretary tracks routing/communication/team_coordination skills separately (routing success=approved, re-routing=rejected)
   - Meeting participation trigger: on meeting end, cross-learning for participants. +1 proficiency for skills related to other participants' roles. Exclude agents with 0 utterances
   - User feedback trigger: 👍/👎 increments approved/rejected_tasks count + proficiency update
   - Error recovery trigger: +2 bonus on failed retry success. LLM call failure records learning_skipped event (learning failure ≠ task failure)

2. #87 Level-Based Autonomy Scope — services/taskService.ts (modify) + services/skillService.ts (modify):
   - Subtask depth limit: B=0, I=1, A=2, E=3. Determined by agent's highest skill level, exceed → VALIDATION_ERROR. Max 10 per task, 30 per project
   - Routine task auto-approve: proficiency≥60 + last 10 tasks 0 failures + complexity='simple' + depth≥1. All 4 conditions met → Intermediate+ auto-complete (skip user approval)
   - buildSkillContext(agentId): dynamically generate autonomy scope description text based on skill list+levels (for Layer 3 prompts)
   - Feedback ratio decline autonomy reduction: last 10 tasks ratio < level requirement ratio → one tier lower autonomy scope. Restore on recovery

Rules:
- #86 routine task auto-complete: default "approved" when no feedback
- #86 Secretary skills: routing, communication, team_coordination
- #87 routine assessment: not for Beginners (depth≥1 = subtasks only)
- #87 Expert also cannot exceed 3-level subtask depth
- Runtime commands must run inside Docker only
```

---

## Round 4 — #88, #91 (Learning State Transition + MANUAL_STEP Verification)

```
Implement #88, #91 from @docs/TODO-phase5.md.

Previous round (#86, #87) completed state:
- SkillService extended: 4 learning triggers (task completion/meeting/feedback/error recovery), Secretary skill tracking
- Autonomy: level-based subtask depth limits, routine auto-approve, buildSkillContext(), feedback ratio autonomy reduction/restore
- PipelineService: 9-stage sequential execution
- AgentStats: real-time aggregation + API

Read these files first:
- packages/server/src/services/skillService.ts (level-up events — learning state transition trigger)
- packages/server/src/services/agent.ts (agent status change — status transition logic)
- packages/server/src/services/agent-matcher.ts (agent matching — learning status exclusion needed)
- packages/client/src/features/office/engine/ (CharacterSprite — visual upgrade insertion point)
- packages/server/src/services/pipelineService.ts (advancePipeline — MANUAL_STEP integration)
- packages/server/src/routes/projects.ts (PATCH /api/projects/:id — manualStepVerification addition)

Order:
1. #88 Learning State Transition + Character Visual Upgrades:
   - Server: on level-up working→learning→idle (10s fixed, no LLM call). agent:status_changed WS. Also after meeting end: meeting→learning→idle. Priority 1 interrupt → immediately cancel learning→idle
   - Server: exclude learning status from agent matcher (same as meeting/offline)
   - Client: Beginner=default sprite, Intermediate=palette swap (color emphasis)+name badge, Advanced=accessory layer overlay (character_config.accessories[]), Expert=particle/filter (glowing aura)
   - Client: level-up celebration effect — agent:skill_level_up → particle at character position + toast notification

2. #91 MANUAL_STEP Verification Mechanism (Step 8,9):
   - ManualStepVerification Zod schema: { evidence: [{ type: 'screenshot'|'url'|'text'|'file', value, description }], checklist: [{ id, label, checked }], userNote? }. At least 1 evidence required
   - PATCH /api/projects/:id extension: add manualStepVerification to body. For Step 8,9: pipelineStepStatus='approved' + evidence required
   - Evidence storage: file/screenshot → project_files UUID reference, url/text → task_events.data inline
   - Record 'manual_step_verified' in task_events (preserved indefinitely)
   - Unchecked checklist items → warning notification (not blocking)

Rules:
- #88 and #91 are independent (server+client vs server)
- #88 learning: 10s fixed pure visual effect, excluded from matching
- #88 accessories: character_config.accessories[] saved server-side, client overlay
- #91 Step 8 complete → Step 9 auto advance, Step 9 complete → project completed
- #91 MANUAL_STEP uses same API as APPROVAL_GATE (difference: AI review vs user execution confirmation)
- Runtime commands must run inside Docker only
```

---

## Round 5 — #92, #93 (Post-Launch Update + Monitoring Views)

```
Implement #92, #93 from @docs/TODO-phase5.md.

Previous round (#88, #91) completed state:
- Learning state: level-up→learning→idle (10s), agent matcher exclusion, character visual upgrades (level-based sprites), level-up celebration effects
- MANUAL_STEP: ManualStepVerification Zod, PATCH /api/projects/:id extension, evidence storage, manual_step_verified events
- PipelineService: 9-stage sequential execution + MANUAL_STEP integration complete
- SkillService: proficiency + level-up + 4 triggers + autonomy scope complete
- AgentStats: real-time aggregation + API complete

Read these files first:
- packages/server/src/services/pipelineService.ts (pipeline status — completed project update path)
- packages/server/src/services/teamService.ts (team query — update team assignment)
- packages/server/src/services/meetingExecutionService.ts (meeting execution — update meeting)
- packages/server/src/services/chat.ts (secretary routing — update request detection)
- packages/server/src/services/agentStatsService.ts (stats API — monitoring data)
- packages/client/src/features/dashboard/ (existing dashboard structure — monitoring view insertion point)
- packages/client/src/stores/agentStore.ts (agent state — monitoring real-time refresh)

Order:
1. #92 Post-Launch Service Update Workflow — services/updateWorkflowService.ts (new):
   - Update trigger: user chat on completed project. Secretary routes to designated team (undesignated → auto-select optimal team)
   - TEAM_MEETING: assigned team meeting (feasibility, risk, priority). Submit result to user
   - REVISION_LOOP: repeat until user satisfied (revise→resubmit). On approval, reference Step 4~6 logic for execution
   - Project status: completed→active (pipeline_step, pipeline_step_status NULL reset). Only pipeline_step=1 reset when user explicitly says "start new pipeline"

2. #93 Agent Monitoring Views — 4 sub-views:
   - Overview: all agent grid, status dots (🟢working/🟡idle/🔴blocked/⚪offline), core metrics (throughput, quality, response time). GET /api/agents/:id/stats calls
   - Individual: per-agent detail — skill+proficiency bars+level badges, task history timeline, 7-day/30-day trends. GET /api/agents/:id/history pagination
   - Comparison: 2+ agents side-by-side comparison (radar/bar charts). Dropdown selection
   - Alerts: stalled tasks (in_progress 30min+), consecutive errors (3+), overload (activeTasks≥4). Time-sorted

Rules:
- #92 and #93 are independent (server workflow vs client views)
- #92 cancelled project reactivation uses same path (completed→active)
- #92 during update status='active' maintained, pipeline step not reused (pipeline_step=NULL)
- #93 Dashboard tab sub-navigation (Overview/Individual/Comparison/Alerts)
- #93 Overview: agentStore-based real-time (WS), Individual/Comparison: stats API calls (on demand)
- Runtime commands must run inside Docker only
```

---

## Round 6 — #94, #95 (Pipeline UI + Skill Growth UI)

```
Implement #94, #95 from @docs/TODO-phase5.md.

Previous round (#92, #93) completed state:
- Update workflow: services/updateWorkflowService.ts (trigger→meeting→REVISION_LOOP→execute, completed→active transition)
- Monitoring views: MonitoringOverview.tsx, AgentDetail.tsx, AgentComparison.tsx, AlertsView.tsx (4 sub-views)
- PipelineService + MANUAL_STEP: 9-stage execution + evidence verification complete
- SkillService: proficiency + level-up + triggers + autonomy scope + learning state all complete

Read these files first:
- packages/client/src/features/projects/ (PipelineView.tsx — pipeline UI extension point)
- packages/client/src/stores/projectStore.ts (project store — pipeline WS handler)
- packages/client/src/lib/ws-handler.ts (project:pipeline_changed event handler addition)
- packages/client/src/features/dashboard/ (agent dashboard — skill bar insertion point)
- packages/client/src/stores/agentStore.ts (agent:skill_level_up WS handler addition)
- packages/shared/src/types.ts (ManualStepVerification type check)

Order:
1. #94 Pipeline UI Extension — PipelineView.tsx (modify) + ManualStepForm.tsx (new):
   - PipelineView extension: MANUAL_STEP (Step 8,9) guide text display + evidence submission form. Revision counter (iteration count + 5/10/15 warnings + cumulative cost)
   - ManualStepForm: evidence input (screenshot upload/URL/text), checklist check UI, userNote input. [Complete Step] → PATCH /api/projects/:id + manualStepVerification
   - Real-time refresh: project:pipeline_changed WS → step/stepStatus update + stage transition animation (✅→🔵)
   - Evidence not submitted → Complete disabled, checklist unchecked → warning popup then allow

2. #95 Skill Growth UI + Level-Up Notifications:
   - SkillProgressBar: proficiency bar (0~100, level colors: B=gray, I=blue, A=purple, E=gold) + level badge (Beginner/Intermediate/Advanced/Expert)
   - agentStore extension: agent:skill_level_up WS → skill refresh + level-up toast ("Developer Kim grew to coding Advanced", success 5s)
   - AgentCard skill bars: proficiency real-time reflect + smooth increase/decrease animation
   - Learning state visualization: dashboard "Learning" indicator + canvas reading animation

Rules:
- #94 and #95 are independent (project UI vs agent UI)
- #94 evidence not submitted → Complete disabled (required)
- #95 skill bar colors: B→I→A→E gradual change
- #95 level-up toast: success type, 5s auto-dismiss
- Runtime commands must run inside Docker only
```

---

## Round 7 — #96 (Unit Tests)

```
Implement #96 from @docs/TODO-phase5.md.

Previous round completed state:
- Phase 5 server (#85~#92): SkillService (proficiency+level-up+4 triggers+autonomy scope), AgentStats (real-time aggregation+API), PipelineService (9-stage+MANUAL_STEP+evidence), UpdateWorkflow (post-launch update+REVISION_LOOP), Learning state (10s transition+matching exclusion)
- Phase 5 frontend (#93~#95): monitoring 4 views (Overview/Individual/Comparison/Alerts), pipeline UI (ManualStepForm+Revision counter), skill growth UI (SkillProgressBar+level-up toast)

Read these files first:
- packages/server/src/services/skillService.ts (test target — proficiency+level-up+triggers+autonomy scope)
- packages/server/src/services/pipelineService.ts (test target — 9 stages+branching+Revision)
- packages/server/src/services/agentStatsService.ts (test target — aggregation SQL)
- packages/server/src/services/updateWorkflowService.ts (test target — update flow)
- packages/server/tests/ (existing test structure — Phase 2~4 utilities+fixtures)
- vitest.config.ts (test configuration)

Tasks:
- #96 Phase 5 Unit Tests (80%+ coverage):
  - skillService.test.ts: proficiency increase/decrease (Δ_up per level: B=5, I=3, A=2, E=1, Δ_down=3, 0~100 clamping). Level-up boundary values (B→I: 10+/60%+, I→A: 30+/75%+, A→E: 100+/85%+). floor() boundary values (I: 5×0.7=3.5→3, A: 5×0.4=2.0→2). Proficiency reset
  - skillService-autonomy.test.ts: subtask depth per-level limit (B=0,I=1,A=2,E=3). Routine 4-condition check. Feedback ratio autonomy reduction/restore
  - skillService-triggers.test.ts: per-trigger proficiency changes, learning_skipped, Secretary skills, routine auto-approve
  - pipelineService.test.ts: 9-stage sequential progression. APPROVAL_GATE block/approve. AUTO_PROCEED auto-advance conditions. MANUAL_STEP evidence required validation. Revision loop notifications (5/10/15). Step 9 → completed
  - agentStatsService.test.ts: each metric SQL accuracy (throughput, quality, errorRate, collaboration)

Rules:
- Coverage target: 80%+ (skillService, pipelineService, agentStatsService, updateWorkflowService)
- LLM mock: learning triggers, pipeline routing, meeting utterances
- Redis mock: ioredis-mock or testcontainers
- floor() boundary values + 0~100 clamping + level-up reset must be tested
- Runtime commands must run inside Docker only
```

---

## Round 8 — #97 (Integration Tests)

```
Implement #97 from @docs/TODO-phase5.md.

Previous round (#96) completed state:
- Phase 5 unit tests all complete: skillService (proficiency+level-up+triggers+autonomy scope), pipelineService (9 stages+branching+Revision), agentStatsService (aggregation SQL)
- Coverage 80%+ achieved

Read these files first:
- packages/server/tests/unit/phase5/ (unit tests — reusable mock/fixture for integration tests)
- packages/server/tests/integration/ (existing integration test structure — Phase 2~4 patterns)
- packages/server/src/services/skillService.ts (integration target)
- packages/server/src/services/pipelineService.ts (integration target)
- packages/server/src/services/updateWorkflowService.ts (integration target)
- packages/server/src/services/agentStatsService.ts (integration target)

Tasks:
- #97 Phase 5 Integration Tests:
  - skill-growth.test.ts: agent create → task assign → complete → approve → proficiency increase → 10 tasks reached → level-up → learning state transition → WS event verify → character visual change verify
  - pipeline-flow.test.ts: project create → Step 1 start → agent auto-routing → task complete → pending_approval → user approve → Step 2 auto advance. AUTO_PROCEED: Step 4 → verification pass → auto advance. MANUAL_STEP: evidence submit → complete
  - update-workflow.test.ts: completed project → update request → team meeting → approve → task execute
  - agent-stats.test.ts: multiple task completions then stats API response verification (throughput, quality, error rate calculation accuracy)

Rules:
- Fastify inject-based API tests + Drizzle DB init fixtures
- WS event verification: agent:skill_level_up, project:pipeline_changed
- LLM mock required (pipeline routing, meeting utterances)
- Core E2E: skill growth → level-up → autonomy scope change → task auto-approve verify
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
| 1 | #85, #89 | SkillService + AgentStats | 2 |
| 2 | #90 | Pipeline Engine 9 Stages | 1 |
| 3 | #86, #87 | Learning Triggers + Autonomy Scope | 2 |
| 4 | #88, #91 | Learning State + MANUAL_STEP | 2 |
| 5 | #92, #93 | Update Workflow + Monitoring Views | 2 |
| 6 | #94, #95 | Pipeline UI + Skill UI | 2 |
| 7 | #96 | Unit Tests | 1 |
| 8 | #97 | Integration Tests | 1 |
| **Total** | | | **13** |
