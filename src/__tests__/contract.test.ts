import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import {
  askResponseSchema,
  authResponseSchema,
  ballsResponseSchema,
  chatHistoryResponseSchema,
  healthResponseSchema,
  leaderboardResponseSchema,
  matchesResponseSchema,
  predictionRecordSchema,
} from "../shared.js";
import { createApp } from "../app.js";
import { env } from "../config/env.js";
import { DEMO_MATCH_ID } from "../data/demoMatchScript.js";
import { InMemoryCommentaryStore, InMemoryInningsSummaryStore } from "../lib/aiStores.js";
import { ChatRateLimiter, InMemoryChatStore } from "../lib/chatStore.js";
import { InMemoryEventBus } from "../lib/eventBus.js";
import { InMemoryMatchStore } from "../lib/matchStore.js";
import { InMemoryPredictionStore } from "../lib/predictionStore.js";
import { InMemoryPushSubscriptionStore } from "../lib/pushStore.js";
import { InMemoryRoomStore } from "../lib/roomStore.js";
import { seedAdmin } from "../lib/seedAdmin.js";
import { InMemorySimulatorLock } from "../lib/simulatorLock.js";
import { InMemoryUserStore } from "../lib/userStore.js";
import { MatchSimulator } from "../services/simulator.js";

describe("API Contract Validation", () => {
  let userStore: InMemoryUserStore;
  let matchStore: InMemoryMatchStore;
  let predictionStore: InMemoryPredictionStore;
  let chatStore: InMemoryChatStore;
  let lock: InMemorySimulatorLock;
  let sim: MatchSimulator;

  beforeEach(async () => {
    userStore = new InMemoryUserStore();
    matchStore = new InMemoryMatchStore();
    predictionStore = new InMemoryPredictionStore(userStore);
    chatStore = new InMemoryChatStore(userStore);
    lock = new InMemorySimulatorLock();
    sim = new MatchSimulator(matchStore, lock, {
      instanceId: "contract-sim",
      predictionStore,
    });
    await matchStore.ensureDemoMatch();
  });

  it("validates every core API response against shared Zod schemas", async () => {
    const app = createApp({
      userStore,
      matchStore,
      predictionStore,
      chatStore,
      chatRateLimiter: new ChatRateLimiter(10, 10_000),
      commentaryStore: new InMemoryCommentaryStore(),
      summaryStore: new InMemoryInningsSummaryStore(),
      roomStore: new InMemoryRoomStore(),
      pushStore: new InMemoryPushSubscriptionStore(),
      eventBus: new InMemoryEventBus(),
      simulatorLock: lock,
      simulator: sim,
      aiModerate: async () => ({ allowed: true }),
      aiPickQuery: async () => "score",
    });

    // 1. Health
    const health = await request(app).get("/api/health");
    expect(health.status).toBe(200);
    expect(() => healthResponseSchema.parse(health.body)).not.toThrow();

    // 2. Auth signup & login
    const signup = await request(app).post("/api/auth/signup").send({
      email: "contract@example.com",
      password: "password123",
      name: "Contract Fan",
    });
    expect(signup.status).toBe(201);
    expect(() => authResponseSchema.parse(signup.body)).not.toThrow();

    const login = await request(app).post("/api/auth/login").send({
      email: "contract@example.com",
      password: "password123",
    });
    expect(login.status).toBe(200);
    expect(() => authResponseSchema.parse(login.body)).not.toThrow();
    const fanToken = login.body.token as string;

    // 3. Admin simulate
    await seedAdmin(userStore);
    const adminLogin = await request(app).post("/api/auth/login").send({
      email: env.ADMIN_EMAIL,
      password: env.ADMIN_PASSWORD,
    });
    const simRes = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${adminLogin.body.token}`);
    expect(simRes.status).toBe(200);
    expect(simRes.body).toEqual({ status: "started", matchId: "demo" });

    // 4. Predictions before over starts
    const predRes = await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ innings: 1, over: 1, bucket: "11+" });
    expect(predRes.status).toBe(201);
    expect(() =>
      predictionRecordSchema.parse(predRes.body.prediction)
    ).not.toThrow();

    // Tick 1 ball
    await sim.tick(DEMO_MATCH_ID);

    // 5. Matches & Balls
    const matchesRes = await request(app).get("/api/matches");
    expect(matchesRes.status).toBe(200);
    expect(() => matchesResponseSchema.parse(matchesRes.body)).not.toThrow();

    const ballsRes = await request(app).get("/api/matches/demo/balls?since=0");
    expect(ballsRes.status).toBe(200);
    expect(() => ballsResponseSchema.parse(ballsRes.body)).not.toThrow();

    // 6. Leaderboard
    const lbRes = await request(app).get("/api/matches/demo/leaderboard");
    expect(lbRes.status).toBe(200);
    expect(() => leaderboardResponseSchema.parse(lbRes.body)).not.toThrow();

    // 7. Chat
    const chatPost = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ text: "Great start!" });
    expect(chatPost.status).toBe(201);

    const chatHist = await request(app).get("/api/matches/demo/chat");
    expect(chatHist.status).toBe(200);
    expect(() => chatHistoryResponseSchema.parse(chatHist.body)).not.toThrow();

    // 8. Ask
    const askRes = await request(app)
      .post("/api/matches/demo/ask")
      .send({ question: "What is the score?" });
    expect(askRes.status).toBe(200);
    expect(() => askResponseSchema.parse(askRes.body)).not.toThrow();

    await sim.stop(DEMO_MATCH_ID);
  });
});
