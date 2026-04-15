# Phase 5: Agent Learning & Pipeline — TODO

> **Source**: `docs/architecture/09-implementation.md` Phase 5
> **Depends on**: Phase 2 completed (#26~#60), Phase 3 completed (#61~#70), Phase 4 completed (#71~#84)
> **References**: 03-agent-system.md, 02-runtime-orchestrator.md, 05-database.md, 06-api.md, 07-frontend-engine.md

---

## Skill Proficiency System

### #85 — SkillService: Proficiency Calculation + Level-Up Determination
- [ ] **Status**: pending
- **Files**: `packages/server/src/services/skillService.ts` (new)
- **Blocked by**: #34 (LLM call service), #46 (task approve/reject API), #10 (skills table)
- **Changes**:
  - [ ] `updateProficiency(agentId, skillType, approved)` — proficiency change on task approve/reject. Approve: `Δ_up = max(1, floor(base × levelPenalty))`, base=5, penalty: beginner=1.0, intermediate=0.7, advanced=0.4, expert=0.2 → B+5, I+3, A+2, E+1. Reject: `Δ_down = 3` fixed. Clamp range 0~100
  - [ ] `checkLevelUp(agentId, skillType)` — check level-up conditions: B→I(10+ tasks, 60%+), I→A(30+ tasks, 75%+), A→E(100+ tasks, 85%+). task_count=total_tasks, feedback_ratio=approved_tasks/total_tasks. If met: update skills.level + reset proficiency to 0 + skills.level_up_at=now()
  - [ ] `recordLearningEvent(agentId, skillType, taskId, prevLevel, newLevel)` — record 'level_up' event in task_events + emit `agent:skill_level_up` WS event
  - [ ] Integrate SkillService into task approve/reject API (#46 `POST /api/tasks/:id/approve`, `POST /api/tasks/:id/reject`) — on approve: `updateProficiency(true)` + `checkLevelUp()`, on reject: `updateProficiency(false)`
- **Key Specs**:
  - proficiency semantics: progress within level, reset to 0 on level-up
  - proficiency not included in level-up conditions — used for matching scoring only
  - floor() result of 0 → minimum 1 guaranteed: `max(1, floor(base × penalty))`
  - No demotion on feedback ratio drop (only temporary scope reduction)
  - No Decay policy: proficiency does not decrease from inactivity
- **Verification**: proficiency calculation accuracy, level-up condition boundary values, 0 reset behavior

### #86 — Learning Trigger Integration (Task Completion / Meeting / Feedback / Error Recovery)
- [ ] **Status**: pending
- **Files**: `packages/server/src/services/skillService.ts` (modify), `packages/server/src/services/meetingResultService.ts` (modify)
- **Blocked by**: #85 (SkillService), #77 (meeting result processing)
- **Changes**:
  - [ ] Task completion trigger — auto-determine related skill type on task completed (keyword-based) + call `updateProficiency()`. Secretary tracks routing/communication/team_coordination skills separately (routing success=approved, re-routing request=rejected)
  - [ ] Meeting participation trigger — cross-learning on meeting end. Participants receive small proficiency +1 on skills related to other participants' roles (cross-domain knowledge). Based on utterance count (exclude agents with 0 utterances)
  - [ ] User feedback trigger — 👍/👎 feedback → increment approved/rejected_tasks count + update proficiency
  - [ ] Error recovery trigger — retry success after task failure → bonus +2 proficiency. LLM call failure → skip learning event + record 'learning_skipped' in task_events (learning failure does not propagate to task failure)
- **Key Specs**:
  - Secretary proficiency: routing(routing success/fail), communication(👍/👎), team_coordination(Auto-Form accept/reject)
  - Auto-completed routine tasks → default "approved" treatment if no feedback
- **Verification**: proficiency change per trigger, learning_skipped event recording

### #87 — Level-based Autonomous Action Scope Application
- [ ] **Status**: pending
- **Files**: `packages/server/src/services/taskService.ts` (modify), `packages/server/src/services/skillService.ts` (modify)
- **Blocked by**: #85 (SkillService), #38 (task system)
- **Changes**:
  - [ ] Subtask depth limit enforcement — Beginner: 0 (cannot create), Intermediate: 1 level, Advanced: 2 levels, Expert: 3 levels. On task creation, determine allowed depth by agent's highest skill level; if exceeded → `VALIDATION_ERROR`
  - [ ] Task auto-approval logic — routine task criteria: ① proficiency ≥ 60, ② 0 failures in last 10 tasks, ③ complexity='simple', ④ depth ≥ 1 (subtasks only). All 4 conditions met → Intermediate+ agent auto-completes (skip user approval)
  - [ ] Layer 3 skill context prompt generation — `buildSkillContext(agentId)`: dynamically generate autonomous scope description text based on agent skill list+level. "You are {skillType} {level} level. Subtask depth up to {depth} levels..."
  - [ ] Temporary scope reduction on feedback ratio drop — if last 10 tasks feedback ratio falls below level requirement, apply one level lower autonomous scope (keep level). Restore when ratio recovers
- **Key Specs**:
  - Max subtasks: 10 per task, halt new creation when project total exceeds 30
  - Even Expert cannot exceed 3 depth levels
  - Routine task does NOT apply to Beginner (depth ≥ 1 condition = subtasks only, Beginner cannot create subtasks)
- **Verification**: subtask creation limits per level, routine task boundary values, scope reduction/restoration

### #88 — Agent learning State Transition + Character Visual Upgrade
- [ ] **Status**: pending
- **Files**: `packages/server/src/services/agentService.ts` (modify), `packages/client/src/features/office/CharacterSprite.ts` (modify)
- **Blocked by**: #85 (SkillService), #22 (character animation)
- **Changes**:
  - [ ] learning state transition — on level-up: `working → learning → idle` (10 seconds fixed). No LLM call, pure visual effect. Emit `agent:status_changed` WS event. Also `meeting → learning → idle` after meeting ends with skill update. Priority 1 interrupt → immediately cancel learning → idle
  - [ ] Block task assignment during learning — exclude learning state from agent matcher (same handling as meeting/offline)
  - [ ] Character visual upgrade — Beginner: base sprite. Intermediate: sprite palette swap (color emphasis) + name tag badge. Advanced: accessory layer overlay (character_config.accessories array). Expert: PixiJS particle/filter (glowing aura effect)
  - [ ] Level-up celebration effect — on level-up, short particle animation on canvas. `agent:skill_level_up` event received → render effect at character position + toast notification
- **Key Specs**:
  - Accessories: stored in server `character_config.accessories[]`, client overlays as PixiJS Container child above base sprite
  - No preview (not provided in Phase 1, auto-applied on level-up)
- **Verification**: learning state 10s then idle return, visual changes per level, celebration effect rendering

---

## AgentStats Real-time Metrics

### #89 — AgentStats Service + API (Real-time Aggregation)
- [ ] **Status**: pending
- **Files**: `packages/server/src/services/agentStatsService.ts` (new), `packages/server/src/routes/agents.ts` (modify)
- **Blocked by**: #34 (LLM call service), #38 (task system)
- **Changes**:
  - [ ] `computeAgentStats(agentId)` — real-time aggregation from tasks, task_events, skills tables. taskThroughput: completed count in last 7 days. qualityScore: AVG(approved/total) × 100. avgResponseTime: average seconds from assigned→started. errorRate: failed ratio in last 7 days. collaborationScore: meeting_participants participation rate × team task contribution. skillGrowthRate: level_up event count in last 30 days. totalTasksCompleted, activeSince
  - [ ] `GET /api/agents/:id/stats` — call `computeAgentStats()` and return result. Response: `{ taskThroughput, qualityScore, avgResponseTime, errorRate, collaborationScore, skillGrowthRate, totalTasksCompleted, activeSince }`
  - [ ] Bootstrap API lightweight version — include only taskThroughput, qualityScore in bootstrap response agents[] (reduce full calculation cost)
- **Key Specs**:
  - No separate DB table — real-time aggregation from tasks, task_events, skills
  - Updated at: calculated on `GET /api/agents/:id/stats` call (no cache)
  - collaborationScore: `(participated meetings / total team meetings) × (completed task contribution ratio in team)`, last 7 days
- **Verification**: SQL query accuracy per metric, bootstrap lightweight version behavior

---

## Project Pipeline

### #90 — Pipeline Engine (9-step Sequential Execution)
- [ ] **Status**: pending
- **Files**: `packages/server/src/services/pipelineService.ts` (new)
- **Blocked by**: #44 (state transition matrix), #34 (LLM call), #35 (secretary routing)
- **Changes**:
  - [ ] `advancePipeline(projectId)` — auto-advance to next step when current step status is approved. pipeline_step++ + pipeline_step_status='in_progress'. Step 9 approved → project.status='completed' + auto-trigger Retrospective meeting
  - [ ] Step type branching — APPROVAL_GATE(Step 1,2,3,7): requires user approval, pending_approval → approved/revision_requested. AUTO_PROCEED(Step 4,5,6): auto-approved when completion conditions verified. MANUAL_STEP(Step 8,9): guide generation then pending_approval, evidence submission required
  - [ ] `triggerPipelineStep(projectId, step)` — auto-route agent on each step start. Step 1,2→Researcher, Step 3→Planner, Step 4→Developer, Step 5,6→Reviewer, Step 7→Planner+Designer, Step 8,9→guide generation only
  - [ ] Revision loop — revision_requested → rework with feedback. No hard limit, staged alerts at 5/10/15+ iterations. Show cumulative cost
  - [ ] Emit `project:pipeline_changed` WS event (on step, stepStatus change)
- **Key Specs**:
  - Sequential execution mandatory (no parallel steps)
  - AUTO_PROCEED completion criteria: all subtasks completed + validation gate pass (build/lint/test)
  - Step 8,9 guide: text generation with step-by-step procedure, commands, checklist
  - Budget 100% reached → auto-pause (prevent infinite loop)
- **Verification**: 9-step sequential progression, APPROVAL_GATE blocking, AUTO_PROCEED auto-advance, MANUAL_STEP evidence submission

### #91 — MANUAL_STEP Verification Mechanism (Step 8,9)
- [ ] **Status**: pending
- **Files**: `packages/server/src/services/pipelineService.ts` (modify), `packages/server/src/routes/projects.ts` (modify)
- **Blocked by**: #90 (pipeline engine), #45 (project CRUD)
- **Changes**:
  - [ ] ManualStepVerification schema — Zod: `{ evidence: [{ type: 'screenshot'|'url'|'text'|'file', value: string, description: string }], checklist: [{ id, label, checked }], userNote?: string }`. evidence minimum 1 required, empty → VALIDATION_ERROR
  - [ ] `PATCH /api/projects/:id` extension — add `manualStepVerification` to body. pipelineStepStatus='approved' + manualStepVerification required (Step 8,9). Evidence storage: file/screenshot → save to project_files then UUID reference, url/text → inline in task_events.data
  - [ ] Record 'manual_step_verified' in task_events — data JSONB stores evidence[] + checklist[]. manual_step_verified events preserved regardless of period (excluded from deletion)
  - [ ] Checklist unchecked warning — show warning notification if unchecked items exist (not blocking, respect user judgment)
- **Key Specs**:
  - Step 8 complete → Step 9 auto-advance, Step 9 complete → project completed
  - MANUAL_STEP uses same API as APPROVAL_GATE (difference: AI artifact review vs user execution confirmation)
- **Verification**: evidence required validation, file/URL/text storage, checklist warning

### #92 — Post-release Service Update Workflow
- [ ] **Status**: pending
- **Files**: `packages/server/src/services/pipelineService.ts` (modify), `packages/server/src/services/updateWorkflowService.ts` (new)
- **Blocked by**: #90 (pipeline engine), #71 (team system), #75 (meeting execution engine)
- **Changes**:
  - [ ] Update trigger — user chat update request on completed project. Secretary agent routes to designated team (auto-select optimal team if none specified)
  - [ ] TEAM_MEETING hosted — assigned team conducts meeting (feasibility, risk, priority assessment). Meeting result submitted to user
  - [ ] REVISION_LOOP — repeat meeting until user satisfied (revise→resubmit). On approval, execute changes referencing Step 4~6 logic
  - [ ] Project state management — completed→active transition (pipeline_step, pipeline_step_status NULL reset). Keep status='active' during update. No pipeline step reuse (pipeline_step=NULL)
- **Key Specs**:
  - pipeline_step=1 reset only when user explicitly requests "start new pipeline"
  - Cancelled project reactivation also uses same path (completed→active)
- **Verification**: full update workflow flow, state transitions, REVISION_LOOP

---

## Monitoring & Dashboard

### #93 — Agent Monitoring View (Overview / Individual / Comparison / Alerts)
- [ ] **Status**: pending
- **Files**: `packages/client/src/features/dashboard/MonitoringOverview.tsx` (new), `packages/client/src/features/dashboard/AgentDetail.tsx` (new), `packages/client/src/features/dashboard/AgentComparison.tsx` (new), `packages/client/src/features/dashboard/AlertsView.tsx` (new)
- **Blocked by**: #89 (AgentStats API), #51 (agent dashboard base)
- **Changes**:
  - [ ] Overview — all agent grid/list, status dots (🟢working/🟡idle/🔴blocked/⚪offline), key metrics (throughput, quality, response time). Agent avatar row + alert badge. Call `GET /api/agents/:id/stats`
  - [ ] Individual Agent — per-agent details: skill list + proficiency bar + level badge, task history timeline, performance metric charts (last 7/30 day trends), settings edit. `GET /api/agents/:id/history` pagination
  - [ ] Comparison — 2+ agents side-by-side comparison (metric radar chart or bar chart). Dropdown to select comparison targets
  - [ ] Alerts — issues requiring attention: stalled tasks (in_progress 30+ min), consecutive errors (3+), overloaded (activeTasks ≥ 4). Sorted by time, based on task_events + system events
- **Key Specs**:
  - Sub-navigation within Dashboard tab (Overview / Individual / Comparison / Alerts)
  - Overview: real-time updates via agentStore (WS events)
  - Individual/Comparison: stats API call (calculated on request)
- **Verification**: each view rendering, metric accuracy, real-time updates

### #94 — Pipeline UI Extension (MANUAL_STEP Evidence Submission + Revision Counter)
- [ ] **Status**: pending
- **Files**: `packages/client/src/features/projects/PipelineView.tsx` (modify), `packages/client/src/features/projects/ManualStepForm.tsx` (new)
- **Blocked by**: #52 (project management UI), #91 (MANUAL_STEP verification)
- **Changes**:
  - [ ] PipelineView extension — show guide text + evidence submission form for MANUAL_STEP stages (Step 8,9). Revision counter: show iteration count + 5/10/15 warning messages + cumulative cost display
  - [ ] ManualStepForm — evidence input (screenshot file upload / URL input / text input). Checklist UI (items generated from guide). userNote input. [Complete Step] submit → `PATCH /api/projects/:id` + manualStepVerification
  - [ ] Pipeline real-time update — `project:pipeline_changed` WS event → update step/stepStatus. Step transition animation (✅ → 🔵 transition)
- **Key Specs**:
  - Complete button disabled if no evidence submitted
  - Unchecked checklist items: warning popup then allow submission
- **Verification**: MANUAL_STEP evidence submission UI, Revision counter, real-time updates

---

## Frontend Skill/Learning UI

### #95 — Skill Growth UI + Level-up Notification
- [ ] **Status**: pending
- **Files**: `packages/client/src/features/dashboard/SkillProgressBar.tsx` (new), `packages/client/src/stores/agentStore.ts` (modify)
- **Blocked by**: #51 (agent dashboard), #85 (SkillService)
- **Changes**:
  - [ ] SkillProgressBar — proficiency bar per skill (0~100, color by level: B=gray, I=blue, A=purple, E=gold). Level badge display (Beginner/Intermediate/Advanced/Expert)
  - [ ] agentStore extension — `agent:skill_level_up` WS event handler. On event: update agent skill list + level-up toast notification ("Developer Kim has grown to coding Advanced")
  - [ ] AgentCard skill bar update — reflect skill changes in real-time on AgentCard. Bar animation on proficiency change (smooth increase/decrease)
  - [ ] learning state visualization — detect learning state in agentStore → "Learning..." indicator on dashboard card + reading animation on canvas
- **Key Specs**:
  - Skill bar colors: gradual color change B→I→A→E
  - Level-up toast: success type, auto-dismiss after 5 seconds
- **Verification**: skill bar rendering, level-up notification behavior, learning state reflection

---

## Testing

### #96 — Phase 5 Unit Tests (Required Coverage 80%+)
- [ ] **Status**: pending
- **Files**: `packages/server/src/services/__tests__/skillService.test.ts` (new), `packages/server/src/services/__tests__/pipelineService.test.ts` (new)
- **Blocked by**: #85~#92 (Phase 5 server implementation)
- **Changes**:
  - [ ] SkillService — proficiency calculation (Δ_up per level: B=5, I=3, A=2, E=1; Δ_down=3 fixed; range 0~100 clamped). Level-up condition boundary values (B→I: 10+tasks/60%+, I→A: 30+tasks/75%+, A→E: 100+tasks/85%+). floor() boundary values (I: 5×0.7=3.5→3, A: 5×0.4=2.0→2). proficiency reset to 0 on level-up
  - [ ] Autonomous action scope — subtask depth per level, routine task 4-condition determination, scope reduction/restoration on feedback ratio drop
  - [ ] PipelineService — 9-step sequential progression, APPROVAL_GATE block/approve, AUTO_PROCEED auto-advance conditions, MANUAL_STEP evidence required validation, Revision loop alerts (5/10/15), Step 9 → completed transition
  - [ ] Learning triggers — proficiency change per trigger, learning_skipped event, Secretary skill tracking, routine auto-approval
- **Key Specs**:
  - Run: `vitest --coverage`
- **Verification**: 80%+ coverage confirmed (Vitest --coverage)

### #97 — Phase 5 Integration Tests
- [ ] **Status**: pending
- **Files**: `packages/server/src/__tests__/integration/skill-growth.test.ts` (new), `packages/server/src/__tests__/integration/pipeline-flow.test.ts` (new)
- **Blocked by**: #96 (unit tests), #85~#95 (Phase 5 full)
- **Changes**:
  - [ ] Skill growth integration flow — agent create → task assign → complete → approve → proficiency increase → 10 tasks achieved → level-up → learning state transition → WS event verify → character visual change verify
  - [ ] Pipeline integration flow — project create → Step 1 start → agent auto-route → task complete → pending_approval → user approve → Step 2 auto-advance. AUTO_PROCEED: Step 4 → validation pass → auto-advance. MANUAL_STEP: evidence submit → complete
  - [ ] Post-release update flow — completed project → update request → team meeting → approve → task execution
  - [ ] AgentStats accuracy — verify stats API response after multiple task completions (throughput, quality, error rate calculation accuracy)
- **Key Specs**:
  - Fastify inject-based API tests, Drizzle DB integration, WS event verification
- **Verification**: Fastify inject API tests pass, Drizzle DB integration, WS event verification

---

## Summary

| Area | TODO | Count |
|------|------|-------|
| Skill Proficiency System | #85~#88 | 4 |
| AgentStats | #89 | 1 |
| Project Pipeline | #90~#92 | 3 |
| Monitoring & Dashboard | #93~#94 | 2 |
| Frontend | #95 | 1 |
| Testing | #96~#97 | 2 |
| **Total** | **#85~#97** | **13** |
