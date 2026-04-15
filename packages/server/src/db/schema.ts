import {
  type AnyPgColumn,
  pgTable,
  uuid,
  varchar,
  text,
  boolean,
  integer,
  bigint,
  numeric,
  date,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
  check,
  primaryKey,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

// ─── agents ────────────────────────────────────────────────────────

export const agents = pgTable('agents', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 100 }).notNull(),
  role: varchar('role', { length: 50 }).notNull().default('custom'),
  personality: text('personality'),
  characterConfig: jsonb('character_config'),
  status: varchar('status', { length: 20 }).notNull().default('idle'),
  teamId: uuid('team_id'),
  currentTaskId: uuid('current_task_id'),
  llmModel: varchar('llm_model', { length: 100 }),
  isDeleting: boolean('is_deleting').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$onUpdateFn(() => new Date()),
}, (table) => [
  index('idx_agents_team').on(table.teamId),
  uniqueIndex('idx_agents_secretary_unique')
    .on(table.role)
    .where(sql`${table.role} = 'secretary'`),
]);

// ─── projects ──────────────────────────────────────────────────────

export const projects = pgTable('projects', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 200 }).notNull(),
  description: text('description'),
  status: varchar('status', { length: 20 }).notNull().default('planning'),
  pipelineStep: integer('pipeline_step'),
  pipelineStepStatus: varchar('pipeline_step_status', { length: 20 }),
  revisionCount: integer('revision_count').notNull().default(0),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$onUpdateFn(() => new Date()),
}, (table) => [
  index('idx_projects_active')
    .on(table.status)
    .where(sql`${table.deletedAt} IS NULL`),
  check('chk_pipeline_step', sql`${table.pipelineStep} >= 1 AND ${table.pipelineStep} <= 9`),
]);

// ─── tasks ─────────────────────────────────────────────────────────

export const tasks = pgTable('tasks', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  title: varchar('title', { length: 500 }).notNull(),
  description: text('description'),
  status: varchar('status', { length: 20 }).notNull().default('pending'),
  assignedAgentId: uuid('assigned_agent_id').references(() => agents.id, { onDelete: 'set null' }),
  createdBy: varchar('created_by', { length: 10 }).notNull().default('user'),
  parentTaskId: uuid('parent_task_id').references((): AnyPgColumn => tasks.id, { onDelete: 'cascade' }),
  depth: integer('depth').notNull().default(0),
  priority: integer('priority').notNull().default(3),
  startedAt: timestamp('started_at', { withTimezone: true }),
  pipelineStep: integer('pipeline_step'),
  complexity: varchar('complexity', { length: 10 }).notNull().default('simple'),
  result: jsonb('result'),
  metadata: jsonb('metadata'),
  errorCount: integer('error_count').notNull().default(0),
  lastError: text('last_error'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$onUpdateFn(() => new Date()),
  completedAt: timestamp('completed_at', { withTimezone: true }),
}, (table) => [
  index('idx_tasks_project').on(table.projectId),
  index('idx_tasks_parent').on(table.parentTaskId),
  index('idx_tasks_agent').on(table.assignedAgentId),
  index('idx_tasks_status')
    .on(table.status)
    .where(sql`${table.status} IN ('pending', 'assigned', 'in_progress')`),
  index('idx_tasks_priority')
    .on(table.priority, table.createdAt)
    .where(sql`${table.status} = 'pending'`),
  index('idx_tasks_pipeline')
    .on(table.pipelineStep)
    .where(sql`${table.pipelineStep} IS NOT NULL`),
  check('chk_depth', sql`${table.depth} >= 0 AND ${table.depth} <= 3`),
  check('chk_priority', sql`${table.priority} >= 1 AND ${table.priority} <= 4`),
]);

// ─── task_dependencies ─────────────────────────────────────────────

export const taskDependencies = pgTable('task_dependencies', {
  taskId: uuid('task_id').notNull().references(() => tasks.id, { onDelete: 'cascade' }),
  dependsOnId: uuid('depends_on_id').notNull().references(() => tasks.id, { onDelete: 'cascade' }),
}, (table) => [
  primaryKey({ columns: [table.taskId, table.dependsOnId] }),
  index('idx_task_deps_depends').on(table.dependsOnId),
  check('chk_no_self_dep', sql`${table.taskId} != ${table.dependsOnId}`),
]);

// ─── chat_messages ────────────────────────────────────────────────

export const chatMessages = pgTable('chat_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  agentId: uuid('agent_id').references(() => agents.id, { onDelete: 'set null' }),
  senderType: varchar('sender_type', { length: 10 }).notNull(),
  channel: varchar('channel', { length: 10 }).notNull().default('general'),
  targetAgentId: uuid('target_agent_id').references(() => agents.id, { onDelete: 'set null' }),
  content: text('content').notNull(),
  metadata: jsonb('metadata'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('idx_chat_project').on(table.projectId, table.createdAt),
  index('idx_chat_direct')
    .on(table.projectId, table.targetAgentId, table.createdAt)
    .where(sql`${table.channel} = 'direct'`),
]);

// ─── teams ────────────────────────────────────────────────────────

export const teams = pgTable('teams', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 200 }).notNull(),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  leadAgentId: uuid('lead_agent_id').references(() => agents.id, { onDelete: 'set null' }),
  status: varchar('status', { length: 20 }).notNull().default('active'),
  meetingSchedule: jsonb('meeting_schedule'),
  successionDepth: integer('succession_depth').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$onUpdateFn(() => new Date()),
}, (table) => [
  index('idx_teams_project_id').on(table.projectId),
  index('idx_teams_lead_agent_id').on(table.leadAgentId),
  check('chk_succession_depth', sql`${table.successionDepth} >= 0 AND ${table.successionDepth} <= 3`),
]);

// ─── skills ───────────────────────────────────────────────────────

export const skills = pgTable('skills', {
  id: uuid('id').primaryKey().defaultRandom(),
  agentId: uuid('agent_id').notNull().references(() => agents.id, { onDelete: 'cascade' }),
  skillType: varchar('skill_type', { length: 50 }).notNull(),
  level: varchar('level', { length: 20 }).notNull().default('beginner'),
  proficiency: integer('proficiency').notNull().default(0),
  totalTasks: integer('total_tasks').notNull().default(0),
  approvedTasks: integer('approved_tasks').notNull().default(0),
  rejectedTasks: integer('rejected_tasks').notNull().default(0),
  levelUpAt: timestamp('level_up_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$onUpdateFn(() => new Date()),
}, (table) => [
  uniqueIndex('idx_skills_agent_skill_type').on(table.agentId, table.skillType),
  index('idx_skills_agent_id').on(table.agentId),
  check('chk_proficiency', sql`${table.proficiency} >= 0 AND ${table.proficiency} <= 100`),
]);

// ─── meetings ────────────────────────────────────────────────────

export const meetings = pgTable('meetings', {
  id: uuid('id').primaryKey().defaultRandom(),
  type: varchar('type', { length: 20 }).notNull(),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  teamId: uuid('team_id').references(() => teams.id, { onDelete: 'set null' }),
  facilitatorId: uuid('facilitator_id').references(() => agents.id, { onDelete: 'set null' }),
  roomId: varchar('room_id', { length: 20 }),
  agenda: text('agenda'),
  status: varchar('status', { length: 20 }).notNull().default('scheduled'),
  scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
  maxRounds: integer('max_rounds').notNull().default(4),
  actualRounds: integer('actual_rounds').notNull().default(0),
  summary: text('summary'),
  summaryModel: varchar('summary_model', { length: 100 }),
  decisions: jsonb('decisions'),
  actionItems: jsonb('action_items'),
  tokenUsage: jsonb('token_usage'),
  startedAt: timestamp('started_at', { withTimezone: true }),
  endedAt: timestamp('ended_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$onUpdateFn(() => new Date()),
}, (table) => [
  index('idx_meetings_project').on(table.projectId),
  index('idx_meetings_room')
    .on(table.roomId)
    .where(sql`${table.status} IN ('scheduled', 'in_progress')`),
  index('idx_meetings_team')
    .on(table.teamId)
    .where(sql`${table.teamId} IS NOT NULL`),
  check('chk_max_rounds', sql`${table.maxRounds} >= 1`),
]);

// ─── meeting_participants ────────────────────────────────────────

export const meetingParticipants = pgTable('meeting_participants', {
  meetingId: uuid('meeting_id').notNull().references(() => meetings.id, { onDelete: 'cascade' }),
  agentId: uuid('agent_id').notNull().references(() => agents.id, { onDelete: 'cascade' }),
}, (table) => [
  primaryKey({ columns: [table.meetingId, table.agentId] }),
]);

// ─── meeting_transcripts ─────────────────────────────────────────

export const meetingTranscripts = pgTable('meeting_transcripts', {
  id: uuid('id').primaryKey().defaultRandom(),
  meetingId: uuid('meeting_id').notNull().references(() => meetings.id, { onDelete: 'cascade' }),
  agentId: uuid('agent_id').references(() => agents.id, { onDelete: 'set null' }),
  round: integer('round').notNull(),
  content: text('content').notNull(),
  replyTo: uuid('reply_to').references((): AnyPgColumn => meetingTranscripts.id),
  utteranceType: varchar('utterance_type', { length: 20 }).notNull(),
  tokenCount: integer('token_count'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('idx_transcript_meeting').on(table.meetingId, table.round),
  check('chk_round', sql`${table.round} >= 1`),
]);

// ─── llm_call_logs ───────────────────────────────────────────────

export const llmCallLogs = pgTable('llm_call_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  agentId: uuid('agent_id').references(() => agents.id, { onDelete: 'set null' }),
  taskId: uuid('task_id').references(() => tasks.id, { onDelete: 'set null' }),
  model: varchar('model', { length: 100 }).notNull(),
  provider: varchar('provider', { length: 50 }).notNull(),
  scope: varchar('scope', { length: 10 }).notNull().default('runtime'),
  tokensInput: integer('tokens_input'),
  tokensOutput: integer('tokens_output'),
  costUsd: numeric('cost_usd', { precision: 10, scale: 6 }),
  latencyMs: integer('latency_ms'),
  statusCode: integer('status_code'),
  prompt: text('prompt'),
  response: text('response'),
  errorMessage: text('error_message'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('idx_llm_logs_created').on(table.createdAt),
  index('idx_llm_logs_agent').on(table.agentId),
  index('idx_llm_logs_task').on(table.taskId),
]);

// ─── daily_usage_summary ─────────────────────────────────────────

export const dailyUsageSummary = pgTable('daily_usage_summary', {
  id: uuid('id').primaryKey().defaultRandom(),
  date: date('date').notNull(),
  agentId: uuid('agent_id').references(() => agents.id, { onDelete: 'set null' }),
  model: varchar('model', { length: 100 }).notNull(),
  provider: varchar('provider', { length: 50 }).notNull(),
  scope: varchar('scope', { length: 10 }).notNull().default('runtime'),
  totalCalls: integer('total_calls').notNull().default(0),
  tokensInput: bigint('tokens_input', { mode: 'number' }).notNull().default(0),
  tokensOutput: bigint('tokens_output', { mode: 'number' }).notNull().default(0),
  costUsd: numeric('cost_usd', { precision: 10, scale: 4 }).notNull().default('0'),
  avgLatencyMs: integer('avg_latency_ms'),
  errorCount: integer('error_count').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('idx_daily_usage_agent')
    .on(table.date, table.agentId, table.model, table.provider, table.scope)
    .where(sql`${table.agentId} IS NOT NULL`),
  uniqueIndex('idx_daily_usage_total')
    .on(table.date, table.model, table.provider, table.scope)
    .where(sql`${table.agentId} IS NULL`),
]);

// ─── project_files ──────────────────────────────────────────────

export const projectFiles = pgTable('project_files', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  filename: varchar('filename', { length: 500 }).notNull(),
  filepath: varchar('filepath', { length: 1000 }).notNull(),
  mimeType: varchar('mime_type', { length: 200 }).notNull(),
  sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
  uploadedBy: varchar('uploaded_by', { length: 10 }).notNull().default('user'),
  metadata: jsonb('metadata').default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('idx_files_project').on(table.projectId),
]);

// ─── budget_settings ────────────────────────────────────────────

export const budgetSettings = pgTable('budget_settings', {
  id: uuid('id').primaryKey().defaultRandom(),
  dailyLimitUsd: numeric('daily_limit_usd', { precision: 10, scale: 2 }).notNull(),
  warningThreshold: integer('warning_threshold').notNull().default(80),
  blockThreshold: integer('block_threshold').notNull().default(100),
  allowOverBudget: boolean('allow_over_budget').notNull().default(false),
  resetHour: integer('reset_hour').notNull().default(0),
  timezone: varchar('timezone', { length: 50 }).notNull().default('Asia/Seoul'),
  scope: varchar('scope', { length: 10 }).notNull().default('total'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$onUpdateFn(() => new Date()),
}, (table) => [
  uniqueIndex('idx_budget_settings_scope').on(table.scope),
  check('chk_daily_limit', sql`${table.dailyLimitUsd} > 0`),
  check('chk_warning_threshold', sql`${table.warningThreshold} >= 1 AND ${table.warningThreshold} <= 100`),
  check('chk_block_threshold', sql`${table.blockThreshold} >= 1 AND ${table.blockThreshold} <= 100`),
  check('chk_warning_le_block', sql`${table.warningThreshold} <= ${table.blockThreshold}`),
  check('chk_reset_hour', sql`${table.resetHour} >= 0 AND ${table.resetHour} <= 23`),
]);

// ─── provider_settings ──────────────────────────────────────────

export const providerSettings = pgTable('provider_settings', {
  id: uuid('id').primaryKey().defaultRandom(),
  provider: varchar('provider', { length: 50 }).notNull().unique(),
  rpmLimit: integer('rpm_limit'),
  tpmLimit: integer('tpm_limit'),
  internalRatio: integer('internal_ratio').notNull().default(80),
  maxConcurrent: integer('max_concurrent').notNull().default(3),
  isEnabled: boolean('is_enabled').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$onUpdateFn(() => new Date()),
}, (table) => [
  check('chk_internal_ratio', sql`${table.internalRatio} >= 1 AND ${table.internalRatio} <= 100`),
  check('chk_max_concurrent', sql`${table.maxConcurrent} >= 1`),
]);

// ─── model_pricing ──────────────────────────────────────────────

export const modelPricing = pgTable('model_pricing', {
  id: uuid('id').primaryKey().defaultRandom(),
  model: varchar('model', { length: 100 }).notNull().unique(),
  provider: varchar('provider', { length: 50 }).notNull(),
  inputCostPerMillion: numeric('input_cost_per_million', { precision: 10, scale: 4 }).notNull(),
  outputCostPerMillion: numeric('output_cost_per_million', { precision: 10, scale: 4 }).notNull(),
  isLocal: boolean('is_local').notNull().default(false),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$onUpdateFn(() => new Date()),
});

// ─── task_events ─────────────────────────────────────────────────

export const taskEvents = pgTable('task_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  taskId: uuid('task_id').notNull().references(() => tasks.id, { onDelete: 'cascade' }),
  eventType: varchar('event_type', { length: 30 }).notNull(),
  agentId: uuid('agent_id').references(() => agents.id, { onDelete: 'set null' }),
  data: jsonb('data'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('idx_task_events').on(table.taskId, table.createdAt),
  index('idx_task_events_agent').on(table.agentId, table.createdAt),
  index('idx_task_events_type').on(table.eventType, table.createdAt),
]);
