// AppError class + error code constants (#27)

export const ERROR_CODES = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHORIZED: 'UNAUTHORIZED',
  NOT_FOUND: 'NOT_FOUND',
  BUDGET_EXCEEDED: 'BUDGET_EXCEEDED',
  RATE_LIMITED: 'RATE_LIMITED',
  LLM_TIMEOUT: 'LLM_TIMEOUT',
  LLM_ERROR: 'LLM_ERROR',
  AGENT_NOT_FOUND: 'AGENT_NOT_FOUND',
  AGENT_OFFLINE: 'AGENT_OFFLINE',
  PROJECT_NOT_FOUND: 'PROJECT_NOT_FOUND',
  TASK_STATE_INVALID: 'TASK_STATE_INVALID',
  TASK_NOT_FOUND: 'TASK_NOT_FOUND',
  DEPENDENCY_CYCLE_DETECTED: 'DEPENDENCY_CYCLE_DETECTED',
  MAX_SUBTASK_DEPTH: 'MAX_SUBTASK_DEPTH',
  DESK_NOT_AVAILABLE: 'DESK_NOT_AVAILABLE',
  SECRETARY_ALREADY_EXISTS: 'SECRETARY_ALREADY_EXISTS',
  PROJECT_STATE_INVALID: 'PROJECT_STATE_INVALID',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: ErrorCode,
    message: string,
    statusCode: number,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}
