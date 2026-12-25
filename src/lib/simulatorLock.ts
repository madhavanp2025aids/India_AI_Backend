import type { Redis } from "ioredis";

export interface SimulatorLock {
  acquire(matchId: string, instanceId: string, ttlMs: number): Promise<boolean>;
  renew(matchId: string, instanceId: string, ttlMs: number): Promise<boolean>;
  release(matchId: string, instanceId: string): Promise<void>;
}

const RENEW_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("pexpire", KEYS[1], ARGV[2])
else
  return 0
end
`;

const RELEASE_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

export class RedisSimulatorLock implements SimulatorLock {
  constructor(private readonly redis: Redis) {}

  private key(matchId: string): string {
    return `lock:sim:${matchId}`;
  }

  async acquire(
    matchId: string,
    instanceId: string,
    ttlMs: number
  ): Promise<boolean> {
    const res = await this.redis.set(
      this.key(matchId),
      instanceId,
      "PX",
      ttlMs,
      "NX"
    );
    return res === "OK";
  }

  async renew(
    matchId: string,
    instanceId: string,
    ttlMs: number
  ): Promise<boolean> {
    const res = await this.redis.eval(
      RENEW_LUA,
      1,
      this.key(matchId),
      instanceId,
      String(ttlMs)
    );
    return res === 1;
  }

  async release(matchId: string, instanceId: string): Promise<void> {
    await this.redis.eval(RELEASE_LUA, 1, this.key(matchId), instanceId);
  }
}

export class InMemorySimulatorLock implements SimulatorLock {
  private locks = new Map<string, { instanceId: string; expiresAt: number }>();

  async acquire(
    matchId: string,
    instanceId: string,
    ttlMs: number
  ): Promise<boolean> {
    const now = Date.now();
    const existing = this.locks.get(matchId);
    if (existing && existing.expiresAt > now) {
      return existing.instanceId === instanceId;
    }
    this.locks.set(matchId, { instanceId, expiresAt: now + ttlMs });
    return true;
  }

  async renew(
    matchId: string,
    instanceId: string,
    ttlMs: number
  ): Promise<boolean> {
    const now = Date.now();
    const existing = this.locks.get(matchId);
    if (!existing || existing.instanceId !== instanceId || existing.expiresAt <= now) {
      return false;
    }
    existing.expiresAt = now + ttlMs;
    return true;
  }

  async release(matchId: string, instanceId: string): Promise<void> {
    const existing = this.locks.get(matchId);
    if (existing && existing.instanceId === instanceId) {
      this.locks.delete(matchId);
    }
  }
}
