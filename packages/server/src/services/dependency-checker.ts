// Task Dependency Cycle Detection (#47)
// DFS-based cycle detection across parentTaskId + task_dependencies
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { tasks, taskDependencies } from '../db/schema.js';
import { AppError, ERROR_CODES } from '../lib/errors.js';
import { TASK_STATUS } from '@ai-office/shared';

const MAX_DEPTH = 10;
const TIMEOUT_MS = 5000;

/**
 * Detect if adding a dependency from taskId → newDependencyId would create a cycle.
 * Uses DFS starting from newDependencyId, following its dependencies.
 * If taskId is reachable from newDependencyId, a cycle would be created.
 *
 * Also checks both parentTaskId and task_dependencies relationships.
 * Throws DEPENDENCY_CYCLE_DETECTED (422) if cycle found or safety limits exceeded.
 */
export async function detectCycle(
  taskId: string,
  newDependencyId: string,
): Promise<void> {
  // Self-dependency is always a cycle
  if (taskId === newDependencyId) {
    throw new AppError(
      ERROR_CODES.DEPENDENCY_CYCLE_DETECTED,
      'Task cannot depend on itself',
      422,
      { path: [taskId] },
    );
  }

  const startTime = Date.now();
  const visited = new Set<string>();
  const path: string[] = [];

  async function dfs(currentId: string, depth: number): Promise<boolean> {
    // Timeout check
    if (Date.now() - startTime > TIMEOUT_MS) {
      throw new AppError(
        ERROR_CODES.DEPENDENCY_CYCLE_DETECTED,
        'Dependency check timed out — rejecting for safety',
        422,
        { timeout: TIMEOUT_MS, visitedCount: visited.size },
      );
    }

    // Depth check
    if (depth > MAX_DEPTH) {
      throw new AppError(
        ERROR_CODES.DEPENDENCY_CYCLE_DETECTED,
        `Dependency depth exceeded maximum (${MAX_DEPTH}) — rejecting for safety`,
        422,
        { maxDepth: MAX_DEPTH, visitedCount: visited.size },
      );
    }

    // Cycle found: we reached the original task
    if (currentId === taskId) {
      return true;
    }

    if (visited.has(currentId)) {
      return false;
    }

    visited.add(currentId);
    path.push(currentId);

    // Follow task_dependencies: currentId depends on → dependsOnId
    const deps = await db
      .select({ dependsOnId: taskDependencies.dependsOnId })
      .from(taskDependencies)
      .where(eq(taskDependencies.taskId, currentId));

    for (const dep of deps) {
      if (await dfs(dep.dependsOnId, depth + 1)) {
        return true;
      }
    }

    // Follow parentTaskId relationship
    const [task] = await db
      .select({ parentTaskId: tasks.parentTaskId })
      .from(tasks)
      .where(eq(tasks.id, currentId))
      .limit(1);

    if (task?.parentTaskId) {
      if (await dfs(task.parentTaskId, depth + 1)) {
        return true;
      }
    }

    path.pop();
    return false;
  }

  const hasCycle = await dfs(newDependencyId, 0);

  if (hasCycle) {
    throw new AppError(
      ERROR_CODES.DEPENDENCY_CYCLE_DETECTED,
      'Adding this dependency would create a cycle',
      422,
      { path: [...path, taskId] },
    );
  }
}

/**
 * Check if a dependency target task is in a failed state.
 * Returns a warning message if so (does not throw).
 */
export async function checkFailedDependency(
  dependencyTargetId: string,
): Promise<string | null> {
  const [target] = await db
    .select({ id: tasks.id, status: tasks.status, title: tasks.title })
    .from(tasks)
    .where(eq(tasks.id, dependencyTargetId))
    .limit(1);

  if (!target) {
    throw new AppError(ERROR_CODES.TASK_NOT_FOUND, 'Dependency target task not found', 404);
  }

  if (target.status === TASK_STATUS.FAILED) {
    return `Warning: dependency target "${target.title}" is in failed state`;
  }

  return null;
}
