import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { env } from "../config/env.js";
import { seedAdmin } from "../lib/seedAdmin.js";
import { InMemoryUserStore } from "../lib/userStore.js";

describe("Auth & RBAC routes", () => {
  let userStore: InMemoryUserStore;

  beforeEach(() => {
    userStore = new InMemoryUserStore();
  });

  it("signs up a fan (ignoring any admin role field), rejects duplicate email, and logs in", async () => {
    const app = createApp({ userStore });

    const signupRes = await request(app).post("/api/auth/signup").send({
      email: "fan@example.com",
      password: "password123",
      name: "Cricket Fan",
      role: "admin",
    });

    expect(signupRes.status).toBe(201);
    expect(signupRes.body.token).toEqual(expect.any(String));
    expect(signupRes.body.user).toMatchObject({
      email: "fan@example.com",
      name: "Cricket Fan",
      role: "fan",
    });
    expect(signupRes.body.user.passwordHash).toBeUndefined();

    // Duplicate email
    const dupRes = await request(app).post("/api/auth/signup").send({
      email: "FAN@example.com",
      password: "password123",
      name: "Duplicate Fan",
    });
    expect(dupRes.status).toBe(409);

    // Login succeeds with correct password
    const loginRes = await request(app).post("/api/auth/login").send({
      email: "fan@example.com",
      password: "password123",
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.token).toEqual(expect.any(String));
    expect(loginRes.body.user.role).toBe("fan");
  });

  it("rejects wrong password with 401", async () => {
    const app = createApp({ userStore });

    await request(app).post("/api/auth/signup").send({
      email: "fan@example.com",
      password: "password123",
      name: "Cricket Fan",
    });

    const wrongPassRes = await request(app).post("/api/auth/login").send({
      email: "fan@example.com",
      password: "wrong-password",
    });

    expect(wrongPassRes.status).toBe(401);
    expect(wrongPassRes.body.token).toBeUndefined();
  });

  it("rejects missing token with 401 and fan on admin route with 403", async () => {
    const app = createApp({ userStore });

    // Missing token
    const noTokenRes = await request(app).get("/api/admin/status");
    expect(noTokenRes.status).toBe(401);

    // Fan token on admin route -> 403
    const signupRes = await request(app).post("/api/auth/signup").send({
      email: "fan@example.com",
      password: "password123",
      name: "Cricket Fan",
    });
    const fanToken = signupRes.body.token as string;

    const fanAdminRes = await request(app)
      .get("/api/admin/status")
      .set("Authorization", `Bearer ${fanToken}`);
    expect(fanAdminRes.status).toBe(403);

    // Seeded admin on admin route -> 200
    await seedAdmin(userStore);
    const adminLoginRes = await request(app).post("/api/auth/login").send({
      email: env.ADMIN_EMAIL,
      password: env.ADMIN_PASSWORD,
    });
    expect(adminLoginRes.status).toBe(200);
    expect(adminLoginRes.body.user.role).toBe("admin");

    const adminRes = await request(app)
      .get("/api/admin/status")
      .set("Authorization", `Bearer ${adminLoginRes.body.token}`);
    expect(adminRes.status).toBe(200);
    expect(adminRes.body).toEqual({ status: "ok", role: "admin" });
  });

  it("rate limits repeated login attempts", async () => {
    const app = createApp({ userStore, loginRateLimitMax: 2 });

    await request(app).post("/api/auth/login").send({
      email: "nobody@example.com",
      password: "bad",
    });
    await request(app).post("/api/auth/login").send({
      email: "nobody@example.com",
      password: "bad",
    });

    const limitedRes = await request(app).post("/api/auth/login").send({
      email: "nobody@example.com",
      password: "bad",
    });
    expect(limitedRes.status).toBe(429);
  });
});
