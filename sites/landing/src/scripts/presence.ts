// Browser side of the live presence feature: one WebSocket to `/__presence`
// (PresenceRoom Durable Object). Reports how many visitors are on the site and
// relays anonymous "someone interacted" pings. No user content is ever sent.

import { KEEPALIVE_INTERVAL_MS, type ServerMessage } from '../worker/presence-types';

export interface PresenceCallbacks {
  /** Number of connected visitors, including this one. 0 while disconnected. */
  onCount(count: number): void;
  /** Another visitor interacted with the page. */
  onPeerInteract(): void;
}

export interface PresenceConnection {
  /** Tell the other visitors that this one interacted. */
  interact(): void;
  stop(): void;
}

const MAX_RETRIES = 3;
const BACKOFF_BASE_MS = 1000;
const PERIODIC_RETRY_MS = 60_000;

export function presenceUrl(location: { protocol: string; host: string }): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/__presence`;
}

/** Parses a server frame. Returns null for anything malformed. */
export function parseServerMessage(raw: unknown): ServerMessage | null {
  if (typeof raw !== 'string') return null;
  try {
    const msg: unknown = JSON.parse(raw);
    if (typeof msg !== 'object' || msg === null || !('t' in msg)) return null;
    return msg as ServerMessage;
  } catch {
    return null;
  }
}

export function connectPresence(url: string, callbacks: PresenceCallbacks): PresenceConnection {
  let ws: WebSocket | null = null;
  let keepaliveId: ReturnType<typeof setInterval> | null = null;
  let retryId: ReturnType<typeof setTimeout> | null = null;
  let retryCount = 0;
  let stopped = false;

  function clearTimers() {
    if (keepaliveId) clearInterval(keepaliveId);
    if (retryId) clearTimeout(retryId);
    keepaliveId = null;
    retryId = null;
  }

  function scheduleReconnect() {
    if (stopped) return;
    if (retryId) clearTimeout(retryId);
    // Exponential backoff (1s, 2s, 4s), then one attempt per minute.
    const delay =
      retryCount < MAX_RETRIES ? BACKOFF_BASE_MS * 2 ** retryCount++ : PERIODIC_RETRY_MS;
    retryId = setTimeout(connect, delay);
  }

  function connect() {
    if (stopped) return;
    try {
      const socket = new WebSocket(url);
      ws = socket;
      socket.onmessage = (event) => {
        const msg = parseServerMessage(event.data);
        if (!msg) return;
        if (msg.t === 'interact') callbacks.onPeerInteract();
        else if (msg.t === 'state' || msg.t === 'join' || msg.t === 'leave') {
          callbacks.onCount(typeof msg.count === 'number' ? msg.count : 0);
        }
      };
      socket.onopen = () => {
        retryCount = 0;
        keepaliveId = setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) socket.send('{"t":"ping"}');
        }, KEEPALIVE_INTERVAL_MS);
      };
      socket.onclose = () => {
        ws = null;
        if (keepaliveId) clearInterval(keepaliveId);
        keepaliveId = null;
        callbacks.onCount(0);
        scheduleReconnect();
      };
    } catch {
      scheduleReconnect();
    }
  }

  function disconnect() {
    clearTimers();
    if (ws) {
      ws.onclose = null;
      ws.close();
      ws = null;
    }
    callbacks.onCount(0);
  }

  function onVisibilityChange() {
    if (document.hidden) {
      disconnect();
    } else {
      retryCount = 0;
      connect();
    }
  }

  function onOnline() {
    retryCount = 0;
    disconnect();
    connect();
  }

  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('online', onOnline);
  connect();

  return {
    interact() {
      if (ws?.readyState === WebSocket.OPEN) ws.send('{"t":"interact"}');
    },
    stop() {
      stopped = true;
      disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('online', onOnline);
    },
  };
}
