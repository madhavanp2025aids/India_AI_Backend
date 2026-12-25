import { prisma } from "./db.js";

export interface PushSubscriptionRecord {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  createdAt: string;
}

export interface PushSubscriptionStore {
  upsert(input: {
    userId: string;
    endpoint: string;
    p256dh: string;
    auth: string;
  }): Promise<PushSubscriptionRecord>;
  removeByEndpoint(userId: string, endpoint: string): Promise<boolean>;
  listByUser(userId: string): Promise<PushSubscriptionRecord[]>;
}

export class PrismaPushSubscriptionStore implements PushSubscriptionStore {
  async upsert(input: {
    userId: string;
    endpoint: string;
    p256dh: string;
    auth: string;
  }): Promise<PushSubscriptionRecord> {
    const row = await prisma.pushSubscription.upsert({
      where: { endpoint: input.endpoint },
      update: {
        userId: input.userId,
        p256dh: input.p256dh,
        auth: input.auth,
      },
      create: {
        userId: input.userId,
        endpoint: input.endpoint,
        p256dh: input.p256dh,
        auth: input.auth,
      },
    });
    return {
      ...row,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async removeByEndpoint(userId: string, endpoint: string): Promise<boolean> {
    const res = await prisma.pushSubscription.deleteMany({
      where: { userId, endpoint },
    });
    return res.count > 0;
  }

  async listByUser(userId: string): Promise<PushSubscriptionRecord[]> {
    const rows = await prisma.pushSubscription.findMany({
      where: { userId },
    });
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
  }
}

export class InMemoryPushSubscriptionStore implements PushSubscriptionStore {
  private items: PushSubscriptionRecord[] = [];
  private counter = 0;

  async upsert(input: {
    userId: string;
    endpoint: string;
    p256dh: string;
    auth: string;
  }): Promise<PushSubscriptionRecord> {
    const existing = this.items.find((i) => i.endpoint === input.endpoint);
    if (existing) {
      existing.userId = input.userId;
      existing.p256dh = input.p256dh;
      existing.auth = input.auth;
      return existing;
    }
    this.counter += 1;
    const rec: PushSubscriptionRecord = {
      id: `push_${this.counter}`,
      userId: input.userId,
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      createdAt: new Date().toISOString(),
    };
    this.items.push(rec);
    return rec;
  }

  async removeByEndpoint(userId: string, endpoint: string): Promise<boolean> {
    const before = this.items.length;
    this.items = this.items.filter(
      (i) => !(i.userId === userId && i.endpoint === endpoint)
    );
    return this.items.length < before;
  }

  async listByUser(userId: string): Promise<PushSubscriptionRecord[]> {
    return this.items.filter((i) => i.userId === userId);
  }
}
