import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { DEMO_MATCH_ID } from "../data/demoMatchScript.js";
import { scorePrediction } from "../domain/predictions.js";
import { InMemoryMatchStore } from "../lib/matchStore.js";
import { InMemoryPredictionStore } from "../lib/predictionStore.js";
import { InMemorySimulatorLock } from "../lib/simulatorLock.js";
import { InMemoryUserStore } from "../lib/userStore.js";
import { MatchSimulator } from "../services/simulator.js";

describe("Predictions & Leaderboard", () => {
  let userStore: InMemoryUserStore;
  let matchStore: InMemoryMatchStore;
  let predictionStore: InMemoryPredictionStore;
  let lock: InMemorySimulatorLock;

  beforeEach(async () => {
    userStore = new InMemoryUserStore();
    matchStore = new InMemoryMatchStore();
    predictionStore = new InMemoryPredictionStore(userStore);
    lock = new InMemorySimulatorLock();
    await matchStore.ensureDemoMatch();
  });

  it("scores 10 for exact bucket, 3 for adjacent, and 0 for opposite", () => {
    expect(scorePrediction("0-5", 5)).toEqual({
      points: 10,
      isCorrect: true,
      actualBucket: "0-5",
    });
    expect(scorePrediction("0-5", 6)).toEqual({
      points: 3,
      isCorrect: false,
      actualBucket: "6-10",
    });
    expect(scorePrediction("0-5", 11)).toEqual({
      points: 0,
      isCorrect: false,
      actualBucket: "11+",
    });
    expect(scorePrediction("6-10", 15)).toEqual({
      points: 3,
      isCorrect: false,
      actualBucket: "11+",
    });
    expect(scorePrediction("11+", 11)).toEqual({
      points: 10,
      isCorrect: true,
      actualBucket: "11+",
    });
  });

  it("rejects late predictions after first delivery including wide or no-ball", async () => {
    const app = createApp({
      userStore,
      matchStore,
      predictionStore,
      simulatorLock: lock,
    });

    const signup = await request(app).post("/api/auth/signup").send({
      email: "fan@example.com",
      password: "password123",
      name: "Fan",
    });
    const token = signup.body.token as string;
    const cycle = await matchStore.getOrCreateActiveCycle(DEMO_MATCH_ID);

    // Wide on first ball of Innings 1 Over 1 locks Innings 1 Over 1
    await matchStore.appendBall({
      matchId: DEMO_MATCH_ID,
      cycleId: cycle.id,
      seq: 1,
      innings: 1,
      over: 1,
      ballInOver: 1,
      runs: 0,
      extras: 1,
      extraType: "wide",
      isWicket: false,
      wicketType: null,
      striker: "Aarav Mehta",
      nonStriker: "Rohan Kulkarni",
      bowler: "Deepak Shenoy",
    });

    const lateAfterWide = await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${token}`)
      .send({ innings: 1, over: 1, bucket: "6-10" });
    expect(lateAfterWide.status).toBe(409);

    // Over 2 is still open; no-ball on Over 2 locks Over 2
    await matchStore.appendBall({
      matchId: DEMO_MATCH_ID,
      cycleId: cycle.id,
      seq: 2,
      innings: 1,
      over: 2,
      ballInOver: 1,
      runs: 4,
      extras: 1,
      extraType: "no_ball",
      isWicket: false,
      wicketType: null,
      striker: "Aarav Mehta",
      nonStriker: "Rohan Kulkarni",
      bowler: "Varun Alva",
    });

    const lateAfterNoBall = await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${token}`)
      .send({ innings: 1, over: 2, bucket: "11+" });
    expect(lateAfterNoBall.status).toBe(409);
  });

  it("rejects duplicate predictions and handles simultaneous requests atomically", async () => {
    const app = createApp({
      userStore,
      matchStore,
      predictionStore,
      simulatorLock: lock,
    });

    const signup = await request(app).post("/api/auth/signup").send({
      email: "fan@example.com",
      password: "password123",
      name: "Fan",
    });
    const token = signup.body.token as string;

    // Simultaneous requests for the same (innings, over)
    const [r1, r2] = await Promise.all([
      request(app)
        .post("/api/matches/demo/predictions")
        .set("Authorization", `Bearer ${token}`)
        .send({ innings: 1, over: 1, bucket: "6-10" }),
      request(app)
        .post("/api/matches/demo/predictions")
        .set("Authorization", `Bearer ${token}`)
        .send({ innings: 1, over: 1, bucket: "11+" }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);

    // Subsequent duplicate also returns 409
    const dupRes = await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${token}`)
      .send({ innings: 1, over: 1, bucket: "0-5" });
    expect(dupRes.status).toBe(409);
  });

  it("settles over runs including extras only once even after restart and updates leaderboard", async () => {
    const sim = new MatchSimulator(matchStore, lock, {
      instanceId: "sim-pred",
      predictionStore,
    });
    const app = createApp({
      userStore,
      matchStore,
      predictionStore,
      simulatorLock: lock,
      simulator: sim,
    });

    const fan1 = await request(app).post("/api/auth/signup").send({
      email: "fan1@example.com",
      password: "password123",
      name: "Alice",
    });
    const fan2 = await request(app).post("/api/auth/signup").send({
      email: "fan2@example.com",
      password: "password123",
      name: "Bob",
    });

    // In DEMO_SCRIPT Over 1 (7 deliveries incl 1 wide + 1 leg_bye): 1+4+1(wd)+0+2+1(lb)+6 = 15 runs -> "11+"
    await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${fan1.body.token}`)
      .send({ innings: 1, over: 1, bucket: "11+" }); // 10 pts

    await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${fan2.body.token}`)
      .send({ innings: 1, over: 1, bucket: "6-10" }); // 3 pts

    await sim.start(DEMO_MATCH_ID);
    // Tick 7 deliveries to complete Over 1
    for (let i = 0; i < 7; i++) {
      await sim.tick(DEMO_MATCH_ID);
    }

    const cycle = await matchStore.getOrCreateActiveCycle(DEMO_MATCH_ID);
    // Re-running settleOver (e.g. after restart) must score 0 additional predictions
    const secondSettle = await predictionStore.settleOver({
      matchId: DEMO_MATCH_ID,
      cycleId: cycle.id,
      innings: 1,
      over: 1,
      actualRuns: 15,
    });
    expect(secondSettle).toHaveLength(0);

    const lbRes = await request(app).get("/api/matches/demo/leaderboard");
    expect(lbRes.status).toBe(200);
    expect(lbRes.body.leaderboard).toEqual([
      {
        rank: 1,
        userId: fan1.body.user.id,
        name: "Alice",
        points: 10,
        correctCount: 1,
        totalPredictions: 1,
      },
      {
        rank: 2,
        userId: fan2.body.user.id,
        name: "Bob",
        points: 3,
        correctCount: 0,
        totalPredictions: 1,
      },
    ]);

    await sim.stop(DEMO_MATCH_ID);
  });
});
