import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { DEMO_MATCH_ID, DEMO_SCRIPT } from "../data/demoMatchScript.js";
import { InMemoryCommentaryStore, InMemoryInningsSummaryStore } from "../lib/aiStores.js";
import { ChatRateLimiter, InMemoryChatStore } from "../lib/chatStore.js";
import { InMemoryEventBus } from "../lib/eventBus.js";
import { InMemoryMatchStore } from "../lib/matchStore.js";
import { InMemoryPredictionStore } from "../lib/predictionStore.js";
import { InMemoryRoomStore } from "../lib/roomStore.js";
import { InMemorySimulatorLock } from "../lib/simulatorLock.js";
import { InMemoryUserStore } from "../lib/userStore.js";
import { MatchSimulator } from "../services/simulator.js";

describe("Show Me Proof & Friends Room", () => {
  let userStore: InMemoryUserStore;
  let matchStore: InMemoryMatchStore;
  let predictionStore: InMemoryPredictionStore;
  let roomStore: InMemoryRoomStore;
  let lock: InMemorySimulatorLock;

  beforeEach(async () => {
    userStore = new InMemoryUserStore();
    matchStore = new InMemoryMatchStore();
    predictionStore = new InMemoryPredictionStore(userStore);
    roomStore = new InMemoryRoomStore();
    lock = new InMemorySimulatorLock();
    await matchStore.ensureDemoMatch();
  });

  it("returns exact proofSeqs for Show Me Proof without breaking answer", async () => {
    const sim = new MatchSimulator(matchStore, lock, { instanceId: "sim-proof" });
    const app = createApp({
      userStore,
      matchStore,
      predictionStore,
      chatStore: new InMemoryChatStore(userStore),
      chatRateLimiter: new ChatRateLimiter(),
      commentaryStore: new InMemoryCommentaryStore(),
      summaryStore: new InMemoryInningsSummaryStore(),
      roomStore,
      eventBus: new InMemoryEventBus(),
      simulatorLock: lock,
      simulator: sim,
      aiPickQuery: async () => "fours_and_sixes",
    });

    await sim.start(DEMO_MATCH_ID);
    // Tick 7 balls (Over 1: seq 1=1 run, seq 2=4 runs, seq 3=wide, seq 4=W, seq 5=2, seq 6=lb, seq 7=6 runs)
    for (let i = 0; i < 7; i++) {
      await sim.tick(DEMO_MATCH_ID);
    }

    const res = await request(app)
      .post("/api/matches/demo/ask")
      .send({ question: "How many fours and sixes?" });

    expect(res.status).toBe(200);
    expect(res.body.answer).toContain("1 four(s) and 1 six(es)");
    expect(res.body.proofSeqs).toEqual([2, 7]);

    await sim.stop(DEMO_MATCH_ID);
  });

  it("creates a Friends Room with join code and filters private leaderboard", async () => {
    const sim = new MatchSimulator(matchStore, lock, {
      instanceId: "sim-room",
      predictionStore,
    });
    const app = createApp({
      userStore,
      matchStore,
      predictionStore,
      chatStore: new InMemoryChatStore(userStore),
      chatRateLimiter: new ChatRateLimiter(),
      commentaryStore: new InMemoryCommentaryStore(),
      summaryStore: new InMemoryInningsSummaryStore(),
      roomStore,
      eventBus: new InMemoryEventBus(),
      simulatorLock: lock,
      simulator: sim,
    });

    const alice = await request(app).post("/api/auth/signup").send({
      email: "alice@example.com",
      password: "password123",
      name: "Alice",
    });
    const bob = await request(app).post("/api/auth/signup").send({
      email: "bob@example.com",
      password: "password123",
      name: "Bob",
    });
    const charlie = await request(app).post("/api/auth/signup").send({
      email: "charlie@example.com",
      password: "password123",
      name: "Charlie",
    });

    // All three predict Over 1
    for (const u of [alice, bob, charlie]) {
      await request(app)
        .post("/api/matches/demo/predictions")
        .set("Authorization", `Bearer ${u.body.token}`)
        .send({ innings: 1, over: 1, bucket: "11+" });
    }

    // Alice creates a Friends Room; Bob joins; Charlie does NOT join
    const createRoomRes = await request(app)
      .post("/api/matches/demo/rooms")
      .set("Authorization", `Bearer ${alice.body.token}`);
    expect(createRoomRes.status).toBe(201);
    const code = createRoomRes.body.room.code as string;
    expect(code).toHaveLength(6);

    const joinRes = await request(app)
      .post("/api/matches/demo/rooms/join")
      .set("Authorization", `Bearer ${bob.body.token}`)
      .send({ code });
    expect(joinRes.status).toBe(200);
    expect(joinRes.body.room.memberIds).toHaveLength(2);

    // Complete Over 1
    await sim.start(DEMO_MATCH_ID);
    for (let i = 0; i < 7; i++) {
      await sim.tick(DEMO_MATCH_ID);
    }

    // Public leaderboard has 3 fans
    const publicLb = await request(app).get("/api/matches/demo/leaderboard");
    expect(publicLb.body.leaderboard).toHaveLength(3);

    // Friends Room leaderboard has only Alice & Bob
    const privateLb = await request(app).get(
      `/api/matches/demo/rooms/${code}/leaderboard`
    );
    expect(privateLb.status).toBe(200);
    expect(privateLb.body.leaderboard).toHaveLength(2);
    expect(
      privateLb.body.leaderboard.map((e: { name: string }) => e.name)
    ).toEqual(["Alice", "Bob"]);

    await sim.stop(DEMO_MATCH_ID);
  });
});
