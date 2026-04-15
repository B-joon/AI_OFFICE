// WebSocket event broadcaster (#28)
// broadcastEvent: Redis INCR ws:seq -> WsEvent wrap -> send to all connections + RPUSH buffer
import type { WsEvent } from '@ai-office/shared';
import { getRedisConnection } from '../lib/redis.js';
import { getActiveConnections } from './connections.js';

export const REDIS_SEQ_KEY = 'ws:seq';
export const REDIS_BUFFER_KEY = 'ws:event_buffer';

const MAX_EVENT_BYTES = 64 * 1024; // 64KB

/**
 * Broadcast a WebSocket event to all connected clients.
 * Assigns a monotonic seq via Redis INCR, wraps as WsEvent,
 * sends to all active connections, and buffers for gap recovery.
 * Returns the assigned seq number.
 */
export async function broadcastEvent<T>(event: string, data: T): Promise<number> {
  const redis = getRedisConnection();

  // Monotonic seq via Redis atomic increment
  const seq = await redis.incr(REDIS_SEQ_KEY);

  const wsEvent: WsEvent<T> = {
    event,
    seq,
    data,
    timestamp: new Date().toISOString(),
  };

  let payload = JSON.stringify(wsEvent);

  // Truncate if > 64KB
  if (Buffer.byteLength(payload, 'utf8') > MAX_EVENT_BYTES) {
    const truncated: WsEvent<{ message: string; originalEvent: string }> = {
      event,
      seq,
      data: { message: '[truncated] Event data exceeded 64KB limit', originalEvent: event },
      timestamp: wsEvent.timestamp,
    };
    payload = JSON.stringify(truncated);
  }

  // Broadcast to all active connections
  for (const ws of getActiveConnections()) {
    if (ws.readyState === 1) {
      // WebSocket.OPEN
      ws.send(payload);
    }
  }

  // Buffer for gap recovery (RPUSH to ws:event_buffer LIST)
  await redis.rpush(REDIS_BUFFER_KEY, payload);

  return seq;
}
