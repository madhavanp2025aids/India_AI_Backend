import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { InMemoryPushSubscriptionStore } from "../lib/pushStore.js";
import { InMemoryUserStore } from "../lib/userStore.js";

describe("Push subscription routes", () => {
  let userStore: InMemoryUserStore;
  let pushStore: InMemoryPushSubscriptionStore;

  beforeEach(() => {
    userStore = new InMemoryUserStore();
    pushStore = new InMemoryPushSubscriptionStore();
  });

  it("subscribes, reports status, and unsubscribes on turn-off", async () => {
    const app = createApp({ userStore, pushStore });

    const signup = await request(app).post("/api/auth/signup").send({
      email: "fan@example.com",
      password: "password123",
      name: "Fan",
    });
    const token = signup.body.token as string;
    const endpoint = "https://push.example.com/sub/123";

    const status0 = await request(app)
      .get("/api/push/status")
      .set("Authorization", `Bearer ${token}`);
    expect(status0.status).toBe(200);
    expect(status0.body).toEqual({ subscribed: false, count: 0 });

    const subRes = await request(app)
      .post("/api/push/subscribe")
      .set("Authorization", `Bearer ${token}`)
      .send({
        endpoint,
        keys: { p256dh: "key-p256dh", auth: "key-auth" },
      });
    expect(subRes.status).toBe(201);
    expect(subRes.body.subscribed).toBe(true);

    const status1 = await request(app)
      .get("/api/push/status")
      .set("Authorization", `Bearer ${token}`);
    expect(status1.body).toEqual({ subscribed: true, count: 1 });

    const delRes = await request(app)
      .delete("/api/push/subscribe")
      .set("Authorization", `Bearer ${token}`)
      .send({ endpoint });
    expect(delRes.status).toBe(200);
    expect(delRes.body.subscribed).toBe(false);
  });
});
