// Shared constants — all values are `as const` typed

// ─── Agent ──────────────────────────────────────────────────

export const AGENT_STATUS = {
  IDLE: 'idle',
  WORKING: 'working',
  MEETING: 'meeting',
  LEARNING: 'learning',
  OFFLINE: 'offline',
} as const;

export const AGENT_ROLES = {
  SECRETARY: 'secretary',
  DEVELOPER: 'developer',
  DESIGNER: 'designer',
  PLANNER: 'planner',
  REVIEWER: 'reviewer',
  RESEARCHER: 'researcher',
  CUSTOM: 'custom',
} as const;

// ─── Task ───────────────────────────────────────────────────

export const TASK_STATUS = {
  PENDING: 'pending',
  ASSIGNED: 'assigned',
  IN_PROGRESS: 'in_progress',
  REVIEW: 'review',
  COMPLETED: 'completed',
  FAILED: 'failed',
} as const;

export const TASK_PRIORITY = {
  USER_DIRECT: 1,
  USER_TRIGGERED: 2,
  AGENT_AUTO: 3,
  BACKGROUND: 4,
} as const;

export const TASK_EVENT_TYPES = {
  CREATED: 'created',
  ASSIGNED: 'assigned',
  STARTED: 'started',
  PROGRESS: 'progress',
  REVIEW_REQUESTED: 'review_requested',
  COMPLETED: 'completed',
  FAILED: 'failed',
  RETRIED: 'retried',
  ESCALATED: 'escalated',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  DELEGATED: 'delegated',
  PAUSED: 'paused',
  RESUMED: 'resumed',
  LEVEL_UP: 'level_up',
} as const;

// ─── Project ────────────────────────────────────────────────

export const PROJECT_STATUS = {
  PLANNING: 'planning',
  ACTIVE: 'active',
  PAUSED: 'paused',
  COMPLETED: 'completed',
} as const;

export const PIPELINE_STEP_STATUS = {
  IN_PROGRESS: 'in_progress',
  PENDING_APPROVAL: 'pending_approval',
  REVISION_REQUESTED: 'revision_requested',
  APPROVED: 'approved',
} as const;

// ─── Team ───────────────────────────────────────────────────

export const TEAM_STATUS = {
  ACTIVE: 'active',
  LEADERLESS: 'leaderless',
} as const;

// ─── Skill ──────────────────────────────────────────────────

export const SKILL_LEVELS = {
  BEGINNER: 'beginner',
  INTERMEDIATE: 'intermediate',
  ADVANCED: 'advanced',
  EXPERT: 'expert',
} as const;

// ─── Meeting ────────────────────────────────────────────────

export const MEETING_TYPES = {
  STAND_UP: 'stand_up',
  PEER_REVIEW: 'peer_review',
  BRAINSTORM: 'brainstorm',
  RETROSPECTIVE: 'retrospective',
} as const;

export const MEETING_STATUS = {
  SCHEDULED: 'scheduled',
  IN_PROGRESS: 'in_progress',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
} as const;

export const UTTERANCE_TYPES = {
  AGREE: 'agree',
  DISAGREE: 'disagree',
  SUPPLEMENT: 'supplement',
  QUESTION: 'question',
  PROPOSE: 'propose',
  SUMMARIZE: 'summarize',
} as const;

// ─── Chat ───────────────────────────────────────────────────

export const SENDER_TYPES = {
  USER: 'user',
  AGENT: 'agent',
  SYSTEM: 'system',
} as const;

export const CHAT_CHANNELS = {
  GENERAL: 'general',
  DIRECT: 'direct',
} as const;

// ─── LLM ────────────────────────────────────────────────────

export const LLM_SCOPE = {
  RUNTIME: 'runtime',
  DEV: 'dev',
} as const;

export const BUDGET_SCOPE = {
  TOTAL: 'total',
  RUNTIME: 'runtime',
  DEV: 'dev',
} as const;

// ─── WebSocket Events ─────────────────────────────────────

export const WS_EVENTS = {
  // Agent events
  AGENT_STATUS_CHANGED: 'agent:status_changed',
  AGENT_CREATED: 'agent:created',
  AGENT_DELETED: 'agent:deleted',
  AGENT_UPDATED: 'agent:updated',

  // Task events
  TASK_CREATED: 'task:created',
  TASK_ASSIGNED: 'task:assigned',
  TASK_PROGRESS: 'task:progress',
  TASK_COMPLETED: 'task:completed',
  TASK_FAILED: 'task:failed',
  TASK_UPDATED: 'task:updated',
  TASK_DELETED: 'task:deleted',
  TASK_PAUSED: 'task:paused',
  TASK_RESUMED: 'task:resumed',
  TASK_APPROVED: 'task:approved',
  TASK_REJECTED: 'task:rejected',
  TASK_DELEGATED: 'task:delegated',
  TASK_ESCALATED: 'task:escalated',

  // Project events
  PROJECT_CREATED: 'project:created',
  PROJECT_UPDATED: 'project:updated',
  PROJECT_DELETED: 'project:deleted',
  PROJECT_PIPELINE_STEP: 'project:pipeline_step',
  PROJECT_PIPELINE_CHANGED: 'project:pipeline_changed',
  PROJECT_FILE_UPLOADED: 'project:file_uploaded',
  PROJECT_FILE_DELETED: 'project:file_deleted',

  // Chat events
  CHAT_MESSAGE: 'chat:message',
  CHAT_NEW_MESSAGE: 'chat:new_message',
  CHAT_MESSAGE_DELETED: 'chat:message_deleted',
  CHAT_STREAMING: 'chat:streaming',
  CHAT_STREAMING_END: 'chat:streaming_end',

  // Meeting events
  MEETING_STARTED: 'meeting:started',
  MEETING_TRANSCRIPT: 'meeting:transcript',
  MEETING_ENDED: 'meeting:ended',

  // Budget events
  BUDGET_WARNING: 'budget:warning',
  BUDGET_EXCEEDED: 'budget:exceeded',
  BUDGET_RESET: 'budget:reset',
  BUDGET_UPDATED: 'budget:updated',

  // Queue events
  QUEUE_DLQ_ADDED: 'queue:dlq_added',

  // Provider events
  PROVIDER_SETTINGS_CHANGED: 'provider:settings_changed',

  // System events
  SYSTEM_NOTIFICATION: 'system:notification',
  SYSTEM_BUDGET_WARNING: 'system:budget_warning',
  SYSTEM_ERROR: 'system:error',
  SYSTEM_FULL_REFRESH: 'system:full_refresh',
  SYSTEM_BOOTSTRAP_OVERSIZED: 'system:bootstrap_oversized',
} as const;

// ─── Office Defaults ────────────────────────────────────────

export const OFFICE_DEFAULTS = {
  MAX_DESKS: 12,
  MEETING_ROOMS: 2,
  MEETING_ROOM_CAPACITY: 6,
  TILE_SIZE: 32,
} as const;
