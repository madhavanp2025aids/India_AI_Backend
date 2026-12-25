import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { createApp } from "../app.js";
import { DEMO_MATCH_ID } from "../data/demoMatchScript.js";
import { InMemoryEventBus } from "../lib/eventBus.js";
import { InMemoryMatchStore } from "../lib/matchStore.js";
import { InMemorySimulatorLock } from "../lib/simulatorLock.js";
import { MatchSimulator } from "../services/simulator.js";
import { attachMatchWebSocketServer } from "../ws/matchWsServer.js";

function listenServer(server: http.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve((server.address() as AddressInfo).port);
    });
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

describe("WebSocket /ws catchup, pub/sub across 2 instances, and heartbeat", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("delivers balls across 2 API instances and catches up on reconnect without gaps or duplicates", async () => {
    const matchStore = new InMemoryMatchStore();
    await matchStore.ensureDemoMatch();
    const lock = new InMemorySimulatorLock();
    const eventBus = new InMemoryEventBus();

    const sim = new MatchSimulator(matchStore, lock, {
      instanceId: "api-1",
      onBall: (payload) => {
        void eventBus.publish(payload.matchId, payload);
      },
    });

    // Instance 1 & Instance 2
    const srv1 = http.createServer(createApp({ matchStore, simulatorLock: lock, simulator: sim }));
    const ws1 = attachMatchWebSocketServer(srv1, { matchStore, eventBus });
    const port1 = await listenServer(srv1);

    const srv2 = http.createServer(createApp({ matchStore, simulatorLock: lock }));
    const ws2 = attachMatchWebSocketServer(srv2, { matchStore, eventBus });
    const port2 = await listenServer(srv2);

    cleanups.push(async () => {
      await sim.stop(DEMO_MATCH_ID);
      await ws1.close();
      await ws2.close();
      await closeServer(srv1);
      await closeServer(srv2);
    });

    await sim.start(DEMO_MATCH_ID);

    // Connect client A to instance 2
    const receivedA: number[] = [];
    const clientA = new WebSocket(`ws://127.0.0.1:${port2}/ws?matchId=demo&since=0`);
    await new Promise<void>((resolve) => clientA.once("open", () => resolve()));
    clientA.on("message", (data) => {
      const msg = JSON.parse(String(data)) as { type: string; seq: number };
      if (msg.type === "ball") receivedA.push(msg.seq);
    });

    // Emit balls 1, 2, 3
    await sim.tick(DEMO_MATCH_ID);
    await sim.tick(DEMO_MATCH_ID);
    await sim.tick(DEMO_MATCH_ID);
    await new Promise((r) => setTimeout(r, 50));

    expect(receivedA).toEqual([1, 2, 3]);

    // Disconnect client A, emit balls 4 & 5 while disconnected
    clientA.close();
    await sim.tick(DEMO_MATCH_ID);
    await sim.tick(DEMO_MATCH_ID);

    // Reconnect client A to instance 1 with since=3, while ball 6 is emitted
    const reconnectedSeqs: number[] = [];
    const clientA2 = new WebSocket(`ws://127.0.0.1:${port1}/ws?matchId=demo&since=3`);
    clientA2.on("message", (data) => {
      const msg = JSON.parse(String(data)) as { type: string; seq: number };
      if (msg.type === "ball") reconnectedSeqs.push(msg.seq);
    });

    await new Promise<void>((resolve) => clientA2.once("open", () => resolve()));
    await sim.tick(DEMO_MATCH_ID);
    await new Promise((r) => setTimeout(r, 80));

    expect(reconnectedSeqs).toEqual([4, 5, 6]);
    clientA2.close();
  });

  it("disconnects unresponsive clients on heartbeat timeout", async () => {
    const matchStore = new InMemoryMatchStore();
    await matchStore.ensureDemoMatch();
    const eventBus = new InMemoryEventBus();

    const srv = http.createServer(createApp({ matchStore }));
    const wsServer = attachMatchWebSocketServer(
      srv,
      { matchStore, eventBus },
      { heartbeatIntervalMs: 40 }
    );
    const port = await listenServer(srv);

    cleanups.push(async () => {
      await wsServer.close();
      await closeServer(srv);
    });

    const client = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
    // Override pong emission to simulate a dead/frozen client
    (client as unknown as { pong: () => void }).pong = () => {};

    const closed = await new Promise<boolean>((resolve) => {
      client.on("close", () => resolve(true));
      setTimeout(() => resolve(false), 500);
    });

    expect(closed).toBe(true);
  });
});
