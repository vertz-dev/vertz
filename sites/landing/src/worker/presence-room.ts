// ── Presence Room — Cloudflare Durable Object ──────────────
// Wraps the pure room logic with Cloudflare's WebSocket API.
// One instance ("landing") holds every visitor of the site.
//
// PRIVACY: No user-generated content is transmitted or stored.
// Only interaction signals and connection lifecycle events.
//
// The class name and binding must stay `PresenceRoom` / `PRESENCE_ROOM`:
// the deployed `vertz-landing` Worker already has this class (migration `v1`).

import {
  createRoom,
  handleJoin,
  handleLeave,
  handleMessage,
  type ConnectionId,
  type RoomState,
} from './presence-room-logic';

export class PresenceRoom implements DurableObject {
  private room: RoomState = createRoom();
  private idToWs = new Map<ConnectionId, WebSocket>();
  private nextId = 0;

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected WebSocket', { status: 426 });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    const connId = `do-${this.nextId++}`;

    const send = (id: ConnectionId, msg: string) => {
      try {
        this.idToWs.get(id)?.send(msg);
      } catch {
        /* closed */
      }
    };

    const broadcast = (msg: string, exclude?: ConnectionId) => {
      for (const [id, ws] of this.idToWs) {
        if (id === exclude) continue;
        try {
          ws.send(msg);
        } catch {
          /* closed */
        }
      }
    };

    server.accept();
    this.idToWs.set(connId, server);

    if (!handleJoin(this.room, connId, send, broadcast)) {
      this.idToWs.delete(connId);
      server.close(1013, 'Room full');
      return new Response(null, { status: 503, statusText: 'Room full' });
    }

    const leave = () => {
      if (!this.idToWs.has(connId)) return;
      this.idToWs.delete(connId);
      handleLeave(this.room, connId, broadcast);
    };

    server.addEventListener('message', (event) => {
      const raw = typeof event.data === 'string' ? event.data : '';
      handleMessage(this.room, connId, raw, send, broadcast);
    });
    server.addEventListener('close', leave);
    server.addEventListener('error', leave);

    return new Response(null, { status: 101, webSocket: client });
  }
}
