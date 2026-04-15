/**
 * WebSocket event handler (#51 + #52) — dispatches WsEvent to Zustand stores.
 * Parses WsEvent JSON → validates seq (drop stale, detect gap) → routes
 * by event prefix to the corresponding store action.
 *
 * Route map:
 *   agent:*   → agentStore.onAgentEvent
 *   chat:*    → chatStore (inline dispatch)
 *   task:*    → taskStore.onTaskEvent
 *   project:* → projectStore.onProjectEvent
 *   meeting:* → meetingStore.onMeetingEvent
 *   team:*    → teamStore.onTeamEvent
 *   budget:*  → budgetStore.onBudgetEvent
 *   system:*  / queue:* / provider:* → systemStore.onSystemEvent
 *   system:full_refresh → re-call bootstrap API
 */

import type { WsEvent } from '@shared/types';
import { WS_EVENTS } from '@shared/constants';
import { wsClient } from './ws-client';
import { useAgentStore } from '../stores/agentStore';
import { useChatStore } from '../stores/chatStore';
import { useSystemStore } from '../stores/systemStore';
import { useProjectStore } from '../stores/projectStore';
import { useTaskStore } from '../stores/taskStore';
import { useMeetingStore } from '../stores/meetingStore';
import { useTeamStore } from '../stores/teamStore';
import { useBudgetStore } from '../stores/budgetStore';
import { useNotificationStore } from '../stores/notificationStore';
import { rebootstrap } from './bootstrap';

// ── Seq tracking ──────────────────────────────────────────────

let lastProcessedSeq = 0;

// ── Per-event-prefix dispatchers ──────────────────────────────

type EventHandler = (event: string, data: unknown) => void;

/** Extensible handler map for additional stores. */
const prefixHandlers = new Map<string, EventHandler>();

/** Register an external handler for an event prefix (e.g. "custom:"). */
export function registerEventHandler(prefix: string, handler: EventHandler): void {
  prefixHandlers.set(prefix, handler);
}

// ── Chat event dispatch ───────────────────────────────────────

function handleChatEvent(event: string, data: unknown): void {
  const store = useChatStore.getState();
  const payload = data as Record<string, unknown>;

  switch (event) {
    case WS_EVENTS.CHAT_NEW_MESSAGE:
      store.addMessage(payload as unknown as Parameters<typeof store.addMessage>[0]);
      break;

    case WS_EVENTS.CHAT_STREAMING: {
      const agentId = (payload.agentId as string) ?? 'unknown';
      store.updateStreamingChunk(agentId, {
        content: (payload.chunk as string) ?? '',
        agentId,
        agentName: (payload.agentName as string) ?? '',
      });
      break;
    }

    case WS_EVENTS.CHAT_STREAMING_END: {
      const agentId = (payload.agentId as string) ?? 'unknown';
      if (payload.message) {
        store.finalizeStreaming(
          agentId,
          payload.message as unknown as Parameters<typeof store.finalizeStreaming>[1],
        );
      }
      break;
    }

    case WS_EVENTS.CHAT_MESSAGE_DELETED: {
      const msgId = payload.id as string | undefined;
      if (msgId) {
        const messages = useChatStore.getState().messages.map((m) =>
          m.id === msgId ? { ...m, content: '[Deleted message]' } : m,
        );
        useChatStore.setState({ messages });
      }
      break;
    }
  }
}

// ── Notification dispatch (event → toast/banner) ──────────────

function dispatchNotification(event: string, data: unknown): void {
  const notify = useNotificationStore.getState();
  const payload = data as Record<string, unknown>;

  switch (event) {
    case WS_EVENTS.TASK_COMPLETED:
      notify.addNotification('success', 'Task Completed', (payload.title as string) ?? 'A task has been completed');
      break;
    case WS_EVENTS.TASK_FAILED:
      notify.addNotification('error', 'Task Failed', (payload.title as string) ?? 'A task has failed');
      break;
    case WS_EVENTS.TASK_ESCALATED:
      notify.addNotification('warning', 'Task Escalated', (payload.title as string) ?? 'Task escalated to user');
      break;
    case WS_EVENTS.BUDGET_WARNING:
      notify.addNotification('warning', 'Budget Warning', `${(payload.usagePercent as number) ?? 80}% of today's budget used`);
      notify.setBanner('warning', 'Budget Warning', `${(payload.usagePercent as number) ?? 80}% of today's budget used`);
      break;
    case WS_EVENTS.BUDGET_EXCEEDED:
      notify.addNotification('error', 'Budget Exceeded', 'Daily budget exceeded, only user direct requests allowed');
      notify.setBanner('error', 'Budget Exceeded', 'Daily budget exceeded, only user direct requests allowed');
      break;
    case WS_EVENTS.BUDGET_RESET:
      notify.addNotification('success', 'Budget Reset', 'Daily budget has been reset');
      notify.clearBanner();
      break;
    case WS_EVENTS.QUEUE_DLQ_ADDED:
      notify.addNotification('error', 'DLQ Entry', (payload.message as string) ?? 'A job was moved to the dead letter queue');
      break;
    case WS_EVENTS.SYSTEM_ERROR:
      notify.addNotification('error', 'System Error', (payload.message as string) ?? 'An error occurred');
      break;
  }
}

// ── Core message handler ──────────────────────────────────────

function handleWsMessage(raw: string): void {
  let wsEvent: WsEvent;
  try {
    wsEvent = JSON.parse(raw);
  } catch {
    console.warn('[ws-handler] Failed to parse WS message');
    return;
  }

  if (typeof wsEvent.seq !== 'number' || typeof wsEvent.event !== 'string') {
    return;
  }

  // Drop stale events
  if (wsEvent.seq <= lastProcessedSeq) {
    return;
  }

  // Gap detection
  if (wsEvent.seq !== lastProcessedSeq + 1) {
    console.warn(
      `[ws-handler] Seq gap: expected ${lastProcessedSeq + 1}, received ${wsEvent.seq}`,
    );
  }

  lastProcessedSeq = wsEvent.seq;
  wsClient.updateLastSeq(wsEvent.seq);

  const eventName = wsEvent.event;

  // ── system:full_refresh → re-hydrate all stores ──
  if (eventName === WS_EVENTS.SYSTEM_FULL_REFRESH) {
    console.info('[ws-handler] full_refresh received — re-hydrating stores');
    rebootstrap();
    return;
  }

  // ── Dispatch notification for relevant events ──
  dispatchNotification(eventName, wsEvent.data);

  // ── Route by prefix ──
  const prefix = eventName.split(':')[0] + ':';

  // Check extensible handler map first
  const extHandler = prefixHandlers.get(prefix);
  if (extHandler) {
    extHandler(eventName, wsEvent.data);
    return;
  }

  // Built-in handlers by prefix
  switch (prefix) {
    case 'agent:':
      useAgentStore.getState().onAgentEvent(eventName, wsEvent.data);
      break;
    case 'chat:':
      handleChatEvent(eventName, wsEvent.data);
      break;
    case 'task:':
      useTaskStore.getState().onTaskEvent(eventName, wsEvent.data);
      break;
    case 'project:':
      useProjectStore.getState().onProjectEvent(eventName, wsEvent.data);
      break;
    case 'meeting:':
      useMeetingStore.getState().onMeetingEvent(eventName, wsEvent.data);
      break;
    case 'team:':
      useTeamStore.getState().onTeamEvent(eventName, wsEvent.data);
      break;
    case 'budget:':
      useBudgetStore.getState().onBudgetEvent(eventName, wsEvent.data);
      break;
    case 'system:':
    case 'queue:':
    case 'provider:':
      useSystemStore.getState().onSystemEvent(eventName, wsEvent.data);
      break;
  }
}

// ── Lifecycle ─────────────────────────────────────────────────

let unsubscribe: (() => void) | null = null;

/** Start listening to wsClient messages and dispatching to stores. */
export function startWsHandler(): void {
  if (unsubscribe) return;

  // Sync WS connection status → notificationStore banner
  wsClient.onStatus((status) => {
    const notify = useNotificationStore.getState();
    if (status === 'disconnected') {
      notify.setBanner('warning', 'Disconnected', 'Server connection lost. Reconnecting...');
    } else if (status === 'connecting') {
      notify.setBanner('warning', 'Reconnecting', 'Reconnecting to server...');
    } else if (status === 'connected') {
      notify.clearBanner();
    }
  });

  unsubscribe = wsClient.onMessage(handleWsMessage);
}

/** Stop dispatching and reset seq counter. */
export function stopWsHandler(): void {
  if (unsubscribe) {
    unsubscribe();
    unsubscribe = null;
  }
  lastProcessedSeq = 0;
}
