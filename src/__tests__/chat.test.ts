import http from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { createApp } from "../app.js";
import { POLITE_MODERATION_MESSAGE } from "../domain/moderation.js";
import { ChatRateLimiter, InMemoryChatStore } from "../lib/chatStore.js";
import { InMemoryEventBus } from "../lib/eventBus.js";
import { InMemoryMatchStore } from "../lib/matchStore.js";
import { InMemoryPredictionStore } from "../lib/predictionStore.js";
import { InMemorySimulatorLock } from "../lib/simulatorLock.js";
import { InMemoryUserStore } from "../lib/userStore.js";
import { attachMatchWebSocketServer } from "../ws/matchWsServer.js";

describe("Chat, Rate Limit, Moderation, and Live WS Delivery", () => {
  let userStore: InMemoryUserStore;
  let matchStore: InMemoryMatchStore;
  let chatStore: InMemoryChatStore;
  let eventBus: InMemoryEventBus;
  const cleanups: Array<() => Promise<void>> = [];

  beforeEach(async () => {
    userStore = new InMemoryUserStore();
    matchStore = new InMemoryMatchStore();
    chatStore = new InMemoryChatStore(userStore);
    eventBus = new InMemoryEventBus();
    await matchStore.ensureDemoMatch();
  });

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("delivers chat live over WS, escapes HTML text, and returns chat history", async () => {
    const app = createApp({
      userStore,
      matchStore,
      predictionStore: new InMemoryPredictionStore(userStore),
      chatStore,
      chatRateLimiter: new ChatRateLimiter(5, 10_000),
      eventBus,
      simulatorLock: new InMemorySimulatorLock(),
      aiModerate: async () => ({ allowed: true, reason: "" }),
    });

    const server = http.createServer(app);
    const wsServer = attachMatchWebSocketServer(server, {
      matchStore,
      eventBus,
    });
    const port = await new Promise<number>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        resolve((server.address() as AddressInfo).port);
      });
    });

    cleanups.push(async () => {
      await wsServer.close();
      await new Promise<void>((r) => server.close(() => r()));
    });

    const signup = await request(app).post("/api/auth/signup").send({
      email: "fan@example.com",
      password: "password123",
      name: "FanOne",
    });
    const token = signup.body.token as string;

    const client = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
    await new Promise<void>((resolve) => client.once("open", () => resolve()));

    const wsMessages: Array<{ type: string; message?: { text: string } }> = [];
    client.on("message", (raw) => {
      wsMessages.push(JSON.parse(String(raw)));
    });

    const postRes = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ text: '<script>alert("xss")</script> What a six!' });

    expect(postRes.status).toBe(201);
    expect(postRes.body.message.text).toBe(
      "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; What a six!"
    );

    await new Promise((r) => setTimeout(r, 50));
    const chatEvent = wsMessages.find((m) => m.type === "chat");
    expect(chatEvent?.message?.text).toBe(
      "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; What a six!"
    );

    const historyRes = await request(app).get("/api/matches/demo/chat");
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.messages).toHaveLength(1);

    client.close();
  });

  it("enforces 5 messages per 10 seconds per user with HTTP 429 and length limit", async () => {
    const app = createApp({
      userStore,
      matchStore,
      predictionStore: new InMemoryPredictionStore(userStore),
      chatStore,
      chatRateLimiter: new ChatRateLimiter(5, 10_000),
      eventBus,
      simulatorLock: new InMemorySimulatorLock(),
      aiModerate: async () => ({ allowed: true, reason: "" }),
    });

    const signup = await request(app).post("/api/auth/signup").send({
      email: "spammer@example.com",
      password: "password123",
      name: "Spammer",
    });
    const token = signup.body.token as string;

    // Message exceeding max length
    const tooLongRes = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ text: "a".repeat(301) });
    expect(tooLongRes.status).toBe(400);

    // 5 allowed messages
    for (let i = 1; i <= 5; i++) {
      const res = await request(app)
        .post("/api/matches/demo/chat")
        .set("Authorization", `Bearer ${token}`)
        .send({ text: `Cheer #${i}` });
      expect(res.status).toBe(201);
    }

    // 6th message within 10s -> 429
    const rateLimitedRes = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ text: "Cheer #6" });
    expect(rateLimitedRes.status).toBe(429);
  });

  it("blocks English, Hinglish, and Tanglish abuse via word-list even when Groq is down (HTTP 422)", async () => {
    const app = createApp({
      userStore,
      matchStore,
      predictionStore: new InMemoryPredictionStore(userStore),
      chatStore,
      chatRateLimiter: new ChatRateLimiter(20, 10_000),
      eventBus,
      simulatorLock: new InMemorySimulatorLock(),
      // Simulate Groq API being down
      aiModerate: async () => {
        throw new Error("Groq API unreachable");
      },
    });

    const signup = await request(app).post("/api/auth/signup").send({
      email: "mod@example.com",
      password: "password123",
      name: "Fan",
    });
    const token = signup.body.token as string;

    // English abuse
    const enRes = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ text: "What a fucking terrible shot" });
    expect(enRes.status).toBe(422);
    expect(enRes.body.error).toBe(POLITE_MODERATION_MESSAGE);

    // Hinglish abuse
    const hiRes = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ text: "Kya chutiya bowling hai" });
    expect(hiRes.status).toBe(422);
    expect(hiRes.body.error).toBe(POLITE_MODERATION_MESSAGE);

    // Tanglish abuse
    const taRes = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ text: "Otha enna shot da idhu" });
    expect(taRes.status).toBe(422);
    expect(taRes.body.error).toBe(POLITE_MODERATION_MESSAGE);

    // Clean message still works even when Groq is down
    const cleanRes = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ text: "Great comeback over!" });
    expect(cleanRes.status).toBe(201);
  });

  it("blocks subtle abuse caught by AI moderation with HTTP 422", async () => {
    const app = createApp({
      userStore,
      matchStore,
      predictionStore: new InMemoryPredictionStore(userStore),
      chatStore,
      chatRateLimiter: new ChatRateLimiter(10, 10_000),
      eventBus,
      simulatorLock: new InMemorySimulatorLock(),
      aiModerate: async () => ({
        allowed: false,
        reason: "Targeted harassment",
      }),
    });

    const signup = await request(app).post("/api/auth/signup").send({
      email: "ai@example.com",
      password: "password123",
      name: "Fan",
    });
    const token = signup.body.token as string;

    const res = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ text: "Go home and never play again loser" });
    expect(res.status).toBe(422);
    expect(res.body.error).toBe(POLITE_MODERATION_MESSAGE);
  });
});
