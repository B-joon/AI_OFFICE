// WebSocket event buffer for gap recovery (#28)
// Reconnect: LRANGE by lastSeq -> filter -> batch deliver
// > 1000 items or offline > 1h -> system:full_refresh
// BullMQ repeat job (every 10 min) LTRIM items older than 1 hour
import type { WebSocket } from 'ws';
import type { WsEvent } from '@ai-office/shared';
import { getRedisConnection } from '../lib/redis.js';
import { REDIS_BUFFER_KEY } from './event-emitter.js';
import { cleanupQueue } from '../queues/index.js';

const MAX_GAP_ITEMS = 1000;
const BUFFER_MAX_AGE_MS = 60 * 60 * 1000; // 1 hour

/**
 * Recover missed events on reconnect.
 * Sends buffered events with seq > lastSeq to the given socket.
 * Emits system:full_refresh if buffer too large or client offline > 1 hour.
 */
export async function recoverGap(socket: WebSocket, lastSeq: number): Promise<void> {
  const redis = getRedisConnection();
  const items = await redis.lrange(REDIS_BUFFER_KEY, 0, -1);

  // Too many buffered items -> full refresh
  if (items.length > MAX_GAP_ITEMS) {
    sendFullRefresh(socket, 'Event buffer exceeds 1000 items');
    return;
  }

  // Filter events with seq > lastSeq
  const missed: string[] = [];
  for (const item of items) {
    try {
      const parsed = JSON.parse(item) as WsEvent;
      if (parsed.seq > lastSeq) {
        missed.push(item);
      }
    } catch {
      // skip malformed entries
    }
  }

  // Check if client was offline > 1 hour
  if (missed.length > 0) {
    try {
      const oldest = JSON.parse(missed[0]) as WsEvent;
      const age = Date.now() - new Date(oldest.timestamp).getTime();
      if (age > BUFFER_MAX_AGE_MS) {
        sendFullRefresh(socket, 'Client offline for over 1 hour');
        return;
      }
    } catch {
      // proceed with delivery
    }
  }

  // Batch deliver missed events
  for (const event of missed) {
    if (socket.readyState === 1) {
      socket.send(event);
    }
  }
}

/**
 * LTRIM ws:event_buffer — remove entries older than 1 hour.
 * Returns count of removed items.
 */
export async function cleanupEventBuffer(): Promise<number> {
  const redis = getRedisConnection();
  const items = await redis.lrange(REDIS_BUFFER_KEY, 0, -1);

  const cutoff = Date.now() - BUFFER_MAX_AGE_MS;
  let removeCount = 0;

  for (const item of items) {
    try {
      const parsed = JSON.parse(item) as WsEvent;
      if (new Date(parsed.timestamp).getTime() < cutoff) {
        removeCount++;
      } else {
        break; // buffer is ordered chronologically, stop at first non-expired
      }
    } catch {
      removeCount++; // remove malformed entries
    }
  }

  if (removeCount > 0) {
    await redis.ltrim(REDIS_BUFFER_KEY, removeCount, -1);
  }

  return removeCount;
}

/**
 * Register BullMQ repeat job for buffer cleanup every 10 minutes.
 */
export async function registerBufferCleanupJob(): Promise<void> {
  await cleanupQueue.add(
    'ws-buffer-cleanup',
    { type: 'ws_buffer' as const },
    {
      repeat: { every: 10 * 60 * 1000 },
      jobId: 'ws-buffer-cleanup',
    },
  );
}

function sendFullRefresh(socket: WebSocket, reason: string): void {
  if (socket.readyState !== 1) return;

  const event: WsEvent<{ reason: string }> = {
    event: 'system:full_refresh',
    seq: 0,
    data: { reason },
    timestamp: new Date().toISOString(),
  };
  socket.send(JSON.stringify(event));
}
