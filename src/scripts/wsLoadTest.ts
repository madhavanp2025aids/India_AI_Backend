import http from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { createApp } from "../app.js";
import { DEMO_MATCH_ID } from "../data/demoMatchScript.js";
import { InMemoryEventBus } from "../lib/eventBus.js";
import { InMemoryMatchStore } from "../lib/matchStore.js";
import { InMemorySimulatorLock } from "../lib/simulatorLock.js";
import { MatchSimulator } from "../services/simulator.js";
import { attachMatchWebSocketServer } from "../ws/matchWsServer.js";

const TOTAL_CLIENTS = 50;
const DROP_COUNT = 10;
const TOTAL_BALLS = 20;

function listenServer(server: http.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve((server.address() as AddressInfo).port);
    });
  });
}

async function run() {
  const matchStore = new InMemoryMatchStore();
  await matchStore.ensureDemoMatch();
  const lock = new InMemorySimulatorLock();
  const eventBus = new InMemoryEventBus();

  const sentAtBySeq = new Map<number, number>();

  const simulator = new MatchSimulator(matchStore, lock, {
    instanceId: "load-sim",
    onBall: (payload) => {
      sentAtBySeq.set(payload.seq, Date.now());
      void eventBus.publish(payload.matchId, payload);
    },
  });

  const srv1 = http.createServer(createApp({ matchStore, simulatorLock: lock, simulator }));
  const ws1 = attachMatchWebSocketServer(srv1, { matchStore, eventBus });
  const port1 = await listenServer(srv1);

  const srv2 = http.createServer(createApp({ matchStore, simulatorLock: lock }));
  const ws2 = attachMatchWebSocketServer(srv2, { matchStore, eventBus });
  const port2 = await listenServer(srv2);

  await simulator.start(DEMO_MATCH_ID);

  interface ClientTracker {
    id: number;
    port: number;
    ws: WebSocket;
    seqs: number[];
    latencies: number[];
    duplicates: number;
  }

  const trackers: ClientTracker[] = [];

  function attachHandlers(tracker: ClientTracker, ws: WebSocket) {
    ws.on("message", (raw) => {
      const msg = JSON.parse(String(raw)) as { type: string; seq: number };
      if (msg.type !== "ball") return;
      const now = Date.now();
      const sentAt = sentAtBySeq.get(msg.seq);
      if (sentAt !== undefined) {
        tracker.latencies.push(now - sentAt);
      }
      if (tracker.seqs.includes(msg.seq)) {
        tracker.duplicates += 1;
      } else {
        tracker.seqs.push(msg.seq);
      }
    });
  }

  // Connect 50 clients (25 to instance 1, 25 to instance 2)
  await Promise.all(
    Array.from({ length: TOTAL_CLIENTS }, (_, i) => {
      const port = i % 2 === 0 ? port1 : port2;
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
      const tracker: ClientTracker = {
        id: i,
        port,
        ws,
        seqs: [],
        latencies: [],
        duplicates: 0,
      };
      attachHandlers(tracker, ws);
      trackers.push(tracker);
      return new Promise<void>((resolve) => ws.once("open", () => resolve()));
    })
  );

  // Emit first 10 balls
  for (let b = 0; b < 10; b++) {
    await simulator.tick(DEMO_MATCH_ID);
    await new Promise((r) => setTimeout(r, 40));
  }

  // Drop 10 clients
  const dropped = trackers.slice(0, DROP_COUNT);
  for (const t of dropped) {
    t.ws.terminate();
  }

  // Emit balls 11..14 while 10 clients are offline
  for (let b = 10; b < 14; b++) {
    await simulator.tick(DEMO_MATCH_ID);
    await new Promise((r) => setTimeout(r, 40));
  }

  // Reconnect the 10 dropped clients to the OTHER instance with since=<lastSeq>
  await Promise.all(
    dropped.map((t) => {
      const lastSeq = t.seqs.length > 0 ? Math.max(...t.seqs) : 0;
      const altPort = t.port === port1 ? port2 : port1;
      const ws = new WebSocket(
        `ws://127.0.0.1:${altPort}/ws?matchId=demo&since=${lastSeq}`
      );
      t.ws = ws;
      t.port = altPort;
      attachHandlers(t, ws);
      return new Promise<void>((resolve) => ws.once("open", () => resolve()));
    })
  );

  // Emit remaining balls 15..20
  for (let b = 14; b < TOTAL_BALLS; b++) {
    await simulator.tick(DEMO_MATCH_ID);
    await new Promise((r) => setTimeout(r, 40));
  }

  // Allow final deliveries to settle
  await new Promise((r) => setTimeout(r, 250));

  let slowestMs = 0;
  let missedBalls = 0;
  let duplicateBalls = 0;
  let outOfOrder = 0;

  for (const t of trackers) {
    for (const lat of t.latencies) {
      if (lat > slowestMs) slowestMs = lat;
    }
    duplicateBalls += t.duplicates;
    const missing = TOTAL_BALLS - t.seqs.length;
    if (missing > 0) missedBalls += missing;

    for (let i = 1; i < t.seqs.length; i++) {
      if (t.seqs[i] <= t.seqs[i - 1]) {
        outOfOrder += 1;
      }
    }
    t.ws.close();
  }

  console.log("=== WS 50-Client Load & Reconnect Report ===");
  console.log(`Clients: ${TOTAL_CLIENTS} (dropped & reconnected: ${DROP_COUNT})`);
  console.log(`Balls emitted: ${TOTAL_BALLS}`);
  console.log(`Slowest delivery: ${slowestMs} ms`);
  console.log(`Missed balls: ${missedBalls}`);
  console.log(`Duplicate balls: ${duplicateBalls}`);
  console.log(`Out-of-order deliveries: ${outOfOrder}`);

  await simulator.stop(DEMO_MATCH_ID);
  await ws1.close();
  await ws2.close();
  srv1.close();
  srv2.close();

  if (missedBalls > 0 || duplicateBalls > 0 || outOfOrder > 0) {
    process.exitCode = 1;
  }
}

void run();
