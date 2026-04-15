/**
 * WebSocket client (#51) — connection management, auto-reconnect, gap recovery.
 * Connects to ws://host/ws?token=JWT&lastSeq=N.
 * Auto-reconnect with exponential backoff: 1s → 2s → 4s → ... → 30s max.
 * Browser WebSocket API auto-responds to protocol-level pings (no manual pong needed).
 * lastSeq stored in localStorage for gap recovery across page refreshes.
 */

export type ConnectionStatus = 'connected' | 'connecting' | 'disconnected';
type StatusListener = (status: ConnectionStatus) => void;
type MessageListener = (data: string) => void;

const LAST_SEQ_KEY = 'ws:lastSeq';
const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;

class WsClient {
  private ws: WebSocket | null = null;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private lastSeq: number;
  private status: ConnectionStatus = 'disconnected';
  private readonly statusListeners = new Set<StatusListener>();
  private readonly messageListeners = new Set<MessageListener>();
  private manualClose = false;

  constructor() {
    this.lastSeq = Number(localStorage.getItem(LAST_SEQ_KEY)) || 0;
  }

  /** Open a WebSocket connection using the stored JWT token. */
  connect(): void {
    if (
      this.ws?.readyState === WebSocket.OPEN ||
      this.ws?.readyState === WebSocket.CONNECTING
    ) {
      return;
    }

    const token = localStorage.getItem('auth_token');
    if (!token) {
      this.setStatus('disconnected');
      return;
    }

    this.manualClose = false;
    this.setStatus('connecting');

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.host;
    const url = `${protocol}//${host}/ws?token=${encodeURIComponent(token)}&lastSeq=${this.lastSeq}`;

    try {
      this.ws = new WebSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.ws.onopen = () => {
      this.reconnectAttempt = 0;
      this.setStatus('connected');
    };

    this.ws.onmessage = (e: MessageEvent) => {
      if (typeof e.data === 'string') {
        for (const listener of this.messageListeners) {
          listener(e.data);
        }
      }
    };

    this.ws.onclose = (e: CloseEvent) => {
      this.ws = null;
      this.setStatus('disconnected');

      // 4001 = auth failure — don't reconnect
      if (!this.manualClose && e.code !== 4001) {
        this.scheduleReconnect();
      }
    };

    this.ws.onerror = () => {
      // onclose fires after onerror — reconnect is handled there
    };
  }

  /** Gracefully close the connection and stop reconnecting. */
  disconnect(): void {
    this.manualClose = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close(1000, 'Client disconnect');
      this.ws = null;
    }
    this.setStatus('disconnected');
  }

  /** Record the latest seq processed (persisted to localStorage). */
  updateLastSeq(seq: number): void {
    this.lastSeq = seq;
    localStorage.setItem(LAST_SEQ_KEY, String(seq));
  }

  getLastSeq(): number {
    return this.lastSeq;
  }

  getStatus(): ConnectionStatus {
    return this.status;
  }

  /** Subscribe to connection status changes. Returns unsubscribe fn. */
  onStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  /** Subscribe to raw incoming messages. Returns unsubscribe fn. */
  onMessage(listener: MessageListener): () => void {
    this.messageListeners.add(listener);
    return () => {
      this.messageListeners.delete(listener);
    };
  }

  // ── Private ────────────────────────────────────────────────

  private setStatus(next: ConnectionStatus): void {
    if (this.status === next) return;
    this.status = next;
    for (const listener of this.statusListeners) {
      listener(next);
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;

    const delay = Math.min(
      RECONNECT_BASE_MS * Math.pow(2, this.reconnectAttempt),
      RECONNECT_MAX_MS,
    );
    this.reconnectAttempt++;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }
}

/** Singleton WS client instance. */
export const wsClient = new WsClient();
