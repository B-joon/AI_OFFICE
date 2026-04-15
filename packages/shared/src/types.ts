// Shared types — source of truth: packages/server/src/db/schema.ts
// Types defined standalone (shared builds before server in monorepo)

// ─── Literal Unions ─────────────────────────────────────────────

export type AgentStatus = 'idle' | 'working' | 'meeting' | 'learning' | 'offline';
export type AgentRole = 'secretary' | 'developer' | 'designer' | 'planner' | 'reviewer' | 'researcher' | 'custom';
export type TaskStatus = 'pending' | 'assigned' | 'in_progress' | 'review' | 'completed' | 'failed';
export type ProjectStatus = 'planning' | 'active' | 'paused' | 'completed';
export type PipelineStepStatus = 'in_progress' | 'pending_approval' | 'revision_requested' | 'approved';
export type SenderType = 'user' | 'agent' | 'system';
export type ChatChannel = 'general' | 'direct';
export type TeamStatus = 'active' | 'leaderless';
export type SkillLevel = 'beginner' | 'intermediate' | 'advanced' | 'expert';
export type MeetingType = 'stand_up' | 'peer_review' | 'brainstorm' | 'retrospective';
export type MeetingStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled';
export type UtteranceType = 'agree' | 'disagree' | 'supplement' | 'question' | 'propose' | 'summarize';
export type LlmScope = 'runtime' | 'dev';
export type BudgetScope = 'total' | 'runtime' | 'dev';
export type TaskEventType =
  | 'created' | 'assigned' | 'started' | 'progress'
  | 'review_requested' | 'completed' | 'failed' | 'retried'
  | 'escalated' | 'approved' | 'rejected' | 'delegated'
  | 'paused' | 'resumed' | 'level_up';
export type NotificationLevel = 'info' | 'warning' | 'error' | 'success';

// ─── JSONB Interfaces ─────────────────────────────────────────

export interface CharacterConfig {
  spriteId: string;
  colorPalette: string;
  deskId: string;
  accessories: string[];
}

export interface MeetingScheduleConfig {
  standUp?: { enabled: boolean; cron: string; maxRounds: number };
  retrospective?: { enabled: boolean; cron: string; maxRounds: number };
}

export interface TokenUsage {
  input: number;
  output: number;
  cost: number;
}

// ─── Office Layout Interfaces ─────────────────────────────────

export interface DeskSlot {
  id: string;
  position: { x: number; y: number };
  facing: 'up' | 'down' | 'left' | 'right';
}

export interface MeetingRoom {
  id: string;
  position: { x: number; y: number };
  size: { width: number; height: number };
  capacity: number;
  seats: Array<{ x: number; y: number }>;
}

export interface FurnitureItem {
  id: string;
  type: string;
  position: { x: number; y: number };
  rotation?: number;
}

export interface OfficeLayout {
  version: number;
  tileSize: number;
  gridSize: { width: number; height: number };
  desks: DeskSlot[];
  meetingRooms: MeetingRoom[];
  walls: Array<{ x: number; y: number; width: number; height: number }>;
  furniture: FurnitureItem[];
}

// ─── Notification ────────────────────────────────────────────

export interface Notification {
  id: string;
  level: NotificationLevel;
  title: string;
  message: string;
  timestamp: string;
  read: boolean;
}

// ─── DB Row Types (InferSelectModel equivalents) ─────────────

export interface AgentRow {
  id: string;
  name: string;
  role: AgentRole;
  personality: string | null;
  characterConfig: CharacterConfig | null;
  status: AgentStatus;
  teamId: string | null;
  currentTaskId: string | null;
  llmModel: string | null;
  isDeleting: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProjectRow {
  id: string;
  name: string;
  description: string | null;
  status: ProjectStatus;
  pipelineStep: number | null;
  pipelineStepStatus: PipelineStepStatus | null;
  revisionCount: number;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface TaskRow {
  id: string;
  projectId: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  assignedAgentId: string | null;
  createdBy: string;
  parentTaskId: string | null;
  depth: number;
  priority: number;
  startedAt: Date | null;
  pipelineStep: number | null;
  complexity: string;
  result: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
  errorCount: number;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
  completedAt: Date | null;
}

export interface TaskDependencyRow {
  taskId: string;
  dependsOnId: string;
}

export interface ChatMessageRow {
  id: string;
  projectId: string;
  agentId: string | null;
  senderType: SenderType;
  channel: ChatChannel;
  targetAgentId: string | null;
  content: string;
  metadata: Record<string, unknown> | null;
  createdAt: Date;
}

export interface TeamRow {
  id: string;
  name: string;
  projectId: string;
  leadAgentId: string | null;
  status: TeamStatus;
  meetingSchedule: MeetingScheduleConfig | null;
  successionDepth: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface SkillRow {
  id: string;
  agentId: string;
  skillType: string;
  level: SkillLevel;
  proficiency: number;
  totalTasks: number;
  approvedTasks: number;
  rejectedTasks: number;
  levelUpAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface MeetingRow {
  id: string;
  type: MeetingType;
  projectId: string;
  teamId: string | null;
  facilitatorId: string | null;
  roomId: string | null;
  agenda: string | null;
  status: MeetingStatus;
  scheduledAt: Date | null;
  maxRounds: number;
  actualRounds: number;
  summary: string | null;
  summaryModel: string | null;
  decisions: Record<string, unknown>[] | null;
  actionItems: Record<string, unknown>[] | null;
  tokenUsage: TokenUsage | null;
  startedAt: Date | null;
  endedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface MeetingParticipantRow {
  meetingId: string;
  agentId: string;
}

export interface MeetingTranscriptRow {
  id: string;
  meetingId: string;
  agentId: string | null;
  round: number;
  content: string;
  replyTo: string | null;
  utteranceType: UtteranceType;
  tokenCount: number | null;
  createdAt: Date;
}

export interface LlmCallLogRow {
  id: string;
  agentId: string | null;
  taskId: string | null;
  model: string;
  provider: string;
  scope: LlmScope;
  tokensInput: number | null;
  tokensOutput: number | null;
  costUsd: string | null;
  latencyMs: number | null;
  statusCode: number | null;
  prompt: string | null;
  response: string | null;
  errorMessage: string | null;
  createdAt: Date;
}

export interface DailyUsageSummaryRow {
  id: string;
  date: string;
  agentId: string | null;
  model: string;
  provider: string;
  scope: LlmScope;
  totalCalls: number;
  tokensInput: number;
  tokensOutput: number;
  costUsd: string;
  avgLatencyMs: number | null;
  errorCount: number;
  createdAt: Date;
}

export interface ProjectFileRow {
  id: string;
  projectId: string;
  filename: string;
  filepath: string;
  mimeType: string;
  sizeBytes: number;
  uploadedBy: string;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

export interface BudgetSettingsRow {
  id: string;
  dailyLimitUsd: string;
  warningThreshold: number;
  blockThreshold: number;
  allowOverBudget: boolean;
  resetHour: number;
  timezone: string;
  scope: BudgetScope;
  updatedAt: Date;
}

export interface ProviderSettingsRow {
  id: string;
  provider: string;
  rpmLimit: number | null;
  tpmLimit: number | null;
  internalRatio: number;
  maxConcurrent: number;
  isEnabled: boolean;
  updatedAt: Date;
}

export interface ModelPricingRow {
  id: string;
  model: string;
  provider: string;
  inputCostPerMillion: string;
  outputCostPerMillion: string;
  isLocal: boolean;
  updatedAt: Date;
}

export interface TaskEventRow {
  id: string;
  taskId: string;
  eventType: TaskEventType;
  agentId: string | null;
  data: Record<string, unknown> | null;
  createdAt: Date;
}

// ─── Insert Types (InferInsertModel equivalents) ─────────────
// Omit auto-generated fields; fields with DB defaults are optional

export interface AgentInsert {
  name: string;
  role?: AgentRole;
  personality?: string | null;
  characterConfig?: CharacterConfig | null;
  status?: AgentStatus;
  teamId?: string | null;
  currentTaskId?: string | null;
  llmModel?: string | null;
  isDeleting?: boolean;
}

export interface ProjectInsert {
  name: string;
  description?: string | null;
  status?: ProjectStatus;
  pipelineStep?: number | null;
  pipelineStepStatus?: PipelineStepStatus | null;
  revisionCount?: number;
}

export interface TaskInsert {
  projectId: string;
  title: string;
  description?: string | null;
  status?: TaskStatus;
  assignedAgentId?: string | null;
  createdBy?: string;
  parentTaskId?: string | null;
  depth?: number;
  priority?: number;
  startedAt?: Date | null;
  pipelineStep?: number | null;
  complexity?: string;
  result?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
  errorCount?: number;
  lastError?: string | null;
}

export interface ChatMessageInsert {
  projectId: string;
  senderType: SenderType;
  content: string;
  agentId?: string | null;
  channel?: ChatChannel;
  targetAgentId?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface TeamInsert {
  name: string;
  projectId: string;
  leadAgentId?: string | null;
  status?: TeamStatus;
  meetingSchedule?: MeetingScheduleConfig | null;
  successionDepth?: number;
}

export interface SkillInsert {
  agentId: string;
  skillType: string;
  level?: SkillLevel;
  proficiency?: number;
  totalTasks?: number;
  approvedTasks?: number;
  rejectedTasks?: number;
  levelUpAt?: Date | null;
}

export interface MeetingInsert {
  type: MeetingType;
  projectId: string;
  teamId?: string | null;
  facilitatorId?: string | null;
  roomId?: string | null;
  agenda?: string | null;
  status?: MeetingStatus;
  scheduledAt?: Date | null;
  maxRounds?: number;
}

export interface TaskEventInsert {
  taskId: string;
  eventType: TaskEventType;
  agentId?: string | null;
  data?: Record<string, unknown> | null;
}

// ─── Composite Types ────────────────────────────────────────

export interface Agent extends AgentRow {
  skills: SkillRow[];
}

export interface AgentStats {
  totalTasks: number;
  completedTasks: number;
  failedTasks: number;
  avgCompletionTimeMs: number;
  successRate: number;
}

// ─── WebSocket Event Wrapper ────────────────────────────────

export interface WsEvent<T = unknown> {
  event: string;
  seq: number;
  data: T;
  timestamp: string;
}
