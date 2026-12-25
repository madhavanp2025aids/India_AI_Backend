import type http from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import type { EventBus } from "../lib/eventBus.js";
import type { MatchStore } from "../lib/matchStore.js";
import type { SimulatorBroadcastPayload } from "../services/simulator.js";

export interface MatchWsOptions {
  heartbeatIntervalMs?: number;
  maxBufferedBytes?: number;
}

interface ClientSession {
  ws: WebSocket;
  matchId: string;
  isAlive: boolean;
  isCatchingUp: boolean;
  lastSentSeq: number;
  buffer: SimulatorBroadcastPayload[];
}

export function attachMatchWebSocketServer(
  server: http.Server,
  deps: { matchStore: MatchStore; eventBus: EventBus },
  options: MatchWsOptions = {}
) {
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 15000;
  const maxBufferedBytes = options.maxBufferedBytes ?? 1024 * 1024; // 1 MB

  const wss = new WebSocketServer({ noServer: true });
  const clientsByMatch = new Map<string, Set<ClientSession>>();
  const unsubscribers = new Map<string, () => Promise<void>>();
  const allClients = new Set<ClientSession>();

  function safeSend(session: ClientSession, data: string): boolean {
    if (session.ws.readyState !== WebSocket.OPEN) return false;
    if (session.ws.bufferedAmount > maxBufferedBytes) {
      session.ws.close(1008, "Slow consumer");
      session.ws.terminate();
      return false;
    }
    session.ws.send(data);
    return true;
  }

  async function ensureMatchSubscription(matchId: string): Promise<void> {
    if (unsubscribers.has(matchId)) return;
    const unsub = await deps.eventBus.subscribe(matchId, (payload) => {
      const sessions = clientsByMatch.get(matchId);
      if (!sessions) return;

      for (const session of sessions) {
        if (session.ws.readyState !== WebSocket.OPEN) continue;

        if (
          payload.type === "chat" ||
          payload.type === "commentary" ||
          payload.type === "innings_summary"
        ) {
          safeSend(session, JSON.stringify(payload));
          continue;
        }

        if (session.isCatchingUp) {
          session.buffer.push(payload);
          continue;
        }

        if (payload.seq > session.lastSentSeq) {
          if (safeSend(session, JSON.stringify(payload))) {
            session.lastSentSeq = payload.seq;
          }
        }
      }
    });
    unsubscribers.set(matchId, unsub);
  }

  function removeClient(session: ClientSession): void {
    allClients.delete(session);
    const set = clientsByMatch.get(session.matchId);
    if (set) {
      set.delete(session);
      if (set.size === 0) {
        clientsByMatch.delete(session.matchId);
        const unsub = unsubscribers.get(session.matchId);
        if (unsub) {
          unsubscribers.delete(session.matchId);
          void unsub();
        }
      }
    }
  }

  server.on("upgrade", (request, socket, head) => {
    const reqUrl = new URL(
      request.url ?? "/",
      `http://${request.headers.host ?? "localhost"}`
    );

    if (reqUrl.pathname !== "/ws") {
      socket.destroy();
      return;
    }

    const matchId = reqUrl.searchParams.get("matchId")?.trim();
    if (!matchId) {
      socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
      socket.destroy();
      return;
    }

    const sinceRaw = reqUrl.searchParams.get("since") ?? "0";
    const since = Number.parseInt(sinceRaw, 10);
    if (!Number.isInteger(since) || since < 0) {
      socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      void handleConnection(ws, matchId, since);
    });
  });

  async function handleConnection(
    ws: WebSocket,
    matchId: string,
    since: number
  ): Promise<void> {
    const session: ClientSession = {
      ws,
      matchId,
      isAlive: true,
      isCatchingUp: true,
      lastSentSeq: since,
      buffer: [],
    };

    allClients.add(session);
    let set = clientsByMatch.get(matchId);
    if (!set) {
      set = new Set();
      clientsByMatch.set(matchId, set);
    }
    set.add(session);

    ws.on("pong", () => {
      session.isAlive = true;
    });

    ws.on("close", () => {
      removeClient(session);
    });

    ws.on("error", () => {
      removeClient(session);
    });

    await ensureMatchSubscription(matchId);

    try {
      // 1. Send missed balls from DB
      const missed = await deps.matchStore.getBallsSince(matchId, since);
      for (const ball of missed) {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (ball.seq > session.lastSentSeq) {
          const msg = JSON.stringify({
            type: "ball",
            seq: ball.seq,
            matchId: ball.matchId,
            cycleId: ball.cycleId,
            ball,
          });
          if (safeSend(session, msg)) {
            session.lastSentSeq = ball.seq;
          }
        }
      }

      // 2. Flush buffered live events in order, deduplicating by seq
      session.buffer.sort((a, b) => a.seq - b.seq);
      for (const buffered of session.buffer) {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (buffered.seq > session.lastSentSeq) {
          if (safeSend(session, JSON.stringify(buffered))) {
            session.lastSentSeq = buffered.seq;
          }
        }
      }
      session.buffer = [];
      session.isCatchingUp = false;
    } catch (err) {
      console.error("Error during WS catchup:", err);
      ws.close(1011, "Catchup failed");
      removeClient(session);
    }
  }

  const heartbeatTimer = setInterval(() => {
    for (const session of allClients) {
      if (session.ws.readyState !== WebSocket.OPEN) {
        removeClient(session);
        continue;
      }
      if (!session.isAlive) {
        session.ws.terminate();
        removeClient(session);
        continue;
      }
      if (session.ws.bufferedAmount > maxBufferedBytes) {
        session.ws.close(1008, "Slow consumer");
        session.ws.terminate();
        removeClient(session);
        continue;
      }
      session.isAlive = false;
      session.ws.ping();
    }
  }, heartbeatIntervalMs);

  async function close(): Promise<void> {
    clearInterval(heartbeatTimer);
    for (const unsub of unsubscribers.values()) {
      await unsub();
    }
    unsubscribers.clear();
    for (const session of allClients) {
      session.ws.terminate();
    }
    allClients.clear();
    wss.close();
  }

  return { wss, close };
}
