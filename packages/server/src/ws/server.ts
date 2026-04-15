// WebSocket server plugin (#28)
// @fastify/websocket registration, JWT query param auth, heartbeat 30s/3 missed -> close
import fp from 'fastify-plugin';
import websocket from '@fastify/websocket';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  addConnection,
  removeConnection,
  getActiveConnections,
  closeAllConnections,
} from './connections.js';
import { recoverGap, registerBufferCleanupJob } from './event-buffer.js';

const HEARTBEAT_INTERVAL_MS = 30_000;
const MAX_MISSED_PONGS = 3;

// Heartbeat tracking per connection (WeakMap — auto GC when connection is removed)
const missedPongs = new WeakMap<object, number>();

async function wsServerPlugin(app: FastifyInstance): Promise<void> {
  await app.register(websocket);

  // WS route — ws://host/ws?token=<JWT>&lastSeq=<N>
  app.get('/ws', { websocket: true }, async (socket, req: FastifyRequest) => {
    const query = req.query as { token?: string; lastSeq?: string };

    // JWT verification from query param
    if (!query.token) {
      socket.close(4001, 'Missing token');
      return;
    }

    try {
      app.jwt.verify(query.token);
    } catch {
      socket.close(4001, 'Invalid or expired token');
      return;
    }

    // Register connection (supports multiple tabs)
    addConnection(socket);
    missedPongs.set(socket, 0);

    // Gap recovery if client provides lastSeq
    const lastSeq = Number(query.lastSeq) || 0;
    if (lastSeq > 0) {
      try {
        await recoverGap(socket, lastSeq);
      } catch (err) {
        app.log.error(err, 'WS gap recovery failed');
      }
    }

    // Pong handler — reset missed count
    socket.on('pong', () => {
      missedPongs.set(socket, 0);
    });

    // Cleanup on close
    socket.on('close', () => {
      removeConnection(socket);
    });

    socket.on('error', (err) => {
      app.log.error(err, 'WebSocket connection error');
      removeConnection(socket);
    });
  });

  // Heartbeat: server -> client ping every 30s, disconnect after 3 missed pongs
  const heartbeatTimer = setInterval(() => {
    for (const ws of getActiveConnections()) {
      const missed = missedPongs.get(ws) ?? 0;
      if (missed >= MAX_MISSED_PONGS) {
        ws.terminate();
        removeConnection(ws);
        continue;
      }
      missedPongs.set(ws, missed + 1);
      ws.ping();
    }
  }, HEARTBEAT_INTERVAL_MS);

  // Register buffer cleanup repeat job (every 10 min)
  try {
    await registerBufferCleanupJob();
  } catch (err) {
    app.log.warn(err, 'Failed to register WS buffer cleanup job');
  }

  // Cleanup on server close
  app.addHook('onClose', async () => {
    clearInterval(heartbeatTimer);
    closeAllConnections();
  });
}

export default fp(wsServerPlugin, { name: 'ws-server', dependencies: ['auth'] });
