// WebSocket connection registry (#28) — shared between server and event-emitter
import type { WebSocket } from 'ws';

const activeConnections = new Set<WebSocket>();

export function addConnection(ws: WebSocket): void {
  activeConnections.add(ws);
}

export function removeConnection(ws: WebSocket): void {
  activeConnections.delete(ws);
}

export function getActiveConnections(): ReadonlySet<WebSocket> {
  return activeConnections;
}

export function closeAllConnections(): void {
  for (const ws of activeConnections) {
    ws.close(1001, 'Server shutting down');
  }
  activeConnections.clear();
}
