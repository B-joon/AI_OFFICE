/**
 * Test fixture factories.
 * Creates test data with sensible defaults, override any field.
 * Uses shared types for type safety — camelCase matches Drizzle schema.
 */

import type {
  AgentInsert,
  ProjectInsert,
  TaskInsert,
  ChatMessageInsert,
  TeamInsert,
  SkillInsert,
  TaskEventInsert,
  CharacterConfig,
} from '@ai-office/shared';

let counter = 0;

function nextId(): string {
  counter += 1;
  return `00000000-0000-0000-0000-${String(counter).padStart(12, '0')}`;
}

export function resetFixtureCounter(): void {
  counter = 0;
}

export function buildAgent(overrides: Partial<AgentInsert & { id: string }> = {}): AgentInsert & { id: string } {
  const id = overrides.id ?? nextId();
  const c = counter;
  return {
    id,
    name: `Agent ${c}`,
    role: 'custom',
    personality: 'A helpful test agent',
    characterConfig: {
      spriteId: 'default',
      colorPalette: 'blue',
      deskId: `desk-${c}`,
      accessories: [],
    } satisfies CharacterConfig,
    status: 'idle',
    teamId: null,
    currentTaskId: null,
    llmModel: null,
    isDeleting: false,
    ...overrides,
  };
}

export function buildProject(overrides: Partial<ProjectInsert & { id: string }> = {}): ProjectInsert & { id: string } {
  const id = overrides.id ?? nextId();
  return {
    id,
    name: `Project ${counter}`,
    description: 'A test project',
    status: 'planning',
    pipelineStep: null,
    pipelineStepStatus: null,
    revisionCount: 0,
    ...overrides,
  };
}

export function buildTask(overrides: Partial<TaskInsert & { id: string }> = {}): TaskInsert & { id: string } {
  const id = overrides.id ?? nextId();
  return {
    id,
    projectId: overrides.projectId ?? nextId(),
    title: `Task ${counter}`,
    description: 'A test task',
    status: 'pending',
    assignedAgentId: null,
    createdBy: 'user',
    parentTaskId: null,
    depth: 0,
    priority: 3,
    startedAt: null,
    pipelineStep: null,
    complexity: 'simple',
    result: null,
    metadata: null,
    errorCount: 0,
    lastError: null,
    ...overrides,
  };
}

export function buildChatMessage(
  overrides: Partial<ChatMessageInsert & { id: string }> = {},
): ChatMessageInsert & { id: string } {
  const id = overrides.id ?? nextId();
  return {
    id,
    projectId: overrides.projectId ?? nextId(),
    senderType: 'user',
    content: `Test message ${counter}`,
    agentId: null,
    channel: 'general',
    targetAgentId: null,
    metadata: null,
    ...overrides,
  };
}

export function buildTeam(overrides: Partial<TeamInsert & { id: string }> = {}): TeamInsert & { id: string } {
  const id = overrides.id ?? nextId();
  return {
    id,
    name: `Team ${counter}`,
    projectId: overrides.projectId ?? nextId(),
    leadAgentId: null,
    status: 'active',
    meetingSchedule: null,
    successionDepth: 0,
    ...overrides,
  };
}

export function buildSkill(overrides: Partial<SkillInsert & { id: string }> = {}): SkillInsert & { id: string } {
  const id = overrides.id ?? nextId();
  return {
    id,
    agentId: overrides.agentId ?? nextId(),
    skillType: 'coding',
    level: 'beginner',
    proficiency: 0,
    totalTasks: 0,
    approvedTasks: 0,
    rejectedTasks: 0,
    levelUpAt: null,
    ...overrides,
  };
}

export function buildTaskEvent(
  overrides: Partial<TaskEventInsert & { id: string }> = {},
): TaskEventInsert & { id: string } {
  const id = overrides.id ?? nextId();
  return {
    id,
    taskId: overrides.taskId ?? nextId(),
    eventType: 'created',
    agentId: null,
    data: null,
    ...overrides,
  };
}
