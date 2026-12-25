import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { env } from "../config/env.js";
import { DEMO_MATCH_ID, DEMO_SCRIPT } from "../data/demoMatchScript.js";
import { InMemoryMatchStore } from "../lib/matchStore.js";
import { seedAdmin } from "../lib/seedAdmin.js";
import { InMemorySimulatorLock } from "../lib/simulatorLock.js";
import { InMemoryUserStore } from "../lib/userStore.js";
import { MatchSimulator } from "../services/simulator.js";

describe("Demo match simulator and match routes", () => {
  let userStore: InMemoryUserStore;
  let matchStore: InMemoryMatchStore;
  let lock: InMemorySimulatorLock;

  beforeEach(async () => {
    userStore = new InMemoryUserStore();
    matchStore = new InMemoryMatchStore();
    lock = new InMemorySimulatorLock();
    await matchStore.ensureDemoMatch();
  });

  it("allows only one active simulator across two server instances", async () => {
    const sim1 = new MatchSimulator(matchStore, lock, { instanceId: "srv-1", intervalMs: 2500 });
    const sim2 = new MatchSimulator(matchStore, lock, { instanceId: "srv-2", intervalMs: 2500 });

    const r1 = await sim1.start(DEMO_MATCH_ID);
    const r2 = await sim2.start(DEMO_MATCH_ID);

    expect(r1).toBe("started");
    expect(r2).toBe("already_running");
    expect(sim1.isRunning(DEMO_MATCH_ID)).toBe(true);
    expect(sim2.isRunning(DEMO_MATCH_ID)).toBe(false);

    await sim1.stop(DEMO_MATCH_ID);
  });

  it("increases seq monotonically across loops and restarts with fresh scorecard per cycle", async () => {
    const sim1 = new MatchSimulator(matchStore, lock, { instanceId: "srv-1" });
    await sim1.start(DEMO_MATCH_ID);

    // Run through the entire first cycle + 1 ball into cycle 2
    for (let i = 0; i < DEMO_SCRIPT.length + 1; i++) {
      await sim1.tick(DEMO_MATCH_ID);
    }

    const allBalls = await matchStore.getBallsSince(DEMO_MATCH_ID, 0);
    expect(allBalls).toHaveLength(DEMO_SCRIPT.length + 1);
    expect(allBalls.map((b) => b.seq)).toEqual(
      Array.from({ length: DEMO_SCRIPT.length + 1 }, (_, i) => i + 1)
    );

    // Last ball should be in cycle 2 with a fresh scorecard (1 ball in cycle 2)
    const cycle2Ball = allBalls[allBalls.length - 1];
    expect(cycle2Ball.cycleId).toBe("cycle_2");
    expect(cycle2Ball.innings).toBe(1);
    expect(cycle2Ball.over).toBe(1);
    expect(cycle2Ball.ballInOver).toBe(1);

    // Simulate server restart: stop sim1 and start sim2
    await sim1.stop(DEMO_MATCH_ID);
    const sim2 = new MatchSimulator(matchStore, lock, { instanceId: "srv-2" });
    await sim2.start(DEMO_MATCH_ID);
    const nextPayload = await sim2.tick(DEMO_MATCH_ID);

    expect(nextPayload?.ball.seq).toBe(DEMO_SCRIPT.length + 2);
    expect(nextPayload?.cycleNumber).toBe(2);
    await sim2.stop(DEMO_MATCH_ID);
  });

  it("enforces admin-only POST /api/matches/:id/simulate and serves GET /api/matches & balls?since=", async () => {
    const simulator = new MatchSimulator(matchStore, lock, { instanceId: "srv-test" });
    const app = createApp({
      userStore,
      matchStore,
      simulatorLock: lock,
      simulator,
    });

    // Unauthenticated simulate -> 401
    const unauthRes = await request(app).post("/api/matches/demo/simulate");
    expect(unauthRes.status).toBe(401);

    // Fan simulate -> 403
    const fanSignup = await request(app).post("/api/auth/signup").send({
      email: "fan@example.com",
      password: "password123",
      name: "Fan",
    });
    const fanRes = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${fanSignup.body.token}`);
    expect(fanRes.status).toBe(403);

    // Admin simulate -> 200
    await seedAdmin(userStore);
    const adminLogin = await request(app).post("/api/auth/login").send({
      email: env.ADMIN_EMAIL,
      password: env.ADMIN_PASSWORD,
    });
    const adminRes = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${adminLogin.body.token}`);
    expect(adminRes.status).toBe(200);
    expect(adminRes.body).toEqual({ status: "started", matchId: "demo" });

    // Produce 3 balls via tick()
    await simulator.tick(DEMO_MATCH_ID);
    await simulator.tick(DEMO_MATCH_ID);
    await simulator.tick(DEMO_MATCH_ID);

    const matchesRes = await request(app).get("/api/matches");
    expect(matchesRes.status).toBe(200);
    expect(matchesRes.body.matches).toHaveLength(1);
    expect(matchesRes.body.matches[0].id).toBe("demo");

    const ballsRes = await request(app).get("/api/matches/demo/balls?since=1");
    expect(ballsRes.status).toBe(200);
    expect(ballsRes.body.balls).toHaveLength(2);
    expect(ballsRes.body.balls.map((b: { seq: number }) => b.seq)).toEqual([2, 3]);

    await simulator.stop(DEMO_MATCH_ID);
  });
});
