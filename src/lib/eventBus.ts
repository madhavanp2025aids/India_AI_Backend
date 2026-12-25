import { EventEmitter } from "node:events";
import type { ChatMessageRecord } from "../shared.js";
import type { Redis } from "ioredis";
import type { SimulatorBroadcastPayload } from "../services/simulator.js";

export type MatchBroadcastEvent =
  | SimulatorBroadcastPayload
  | {
      type: "chat";
      matchId: string;
      message: ChatMessageRecord;
    }
  | {
      type: "commentary";
      matchId: string;
      seq: number;
      ballId: string;
      text: string;
      model: string;
    }
  | {
      type: "innings_summary";
      matchId: string;
      cycleId: string;
      innings: number;
      highlights: [string, string, string];
      model: string;
    };

export type BallEventHandler = (payload: MatchBroadcastEvent) => void;

export interface EventBus {
  publish(matchId: string, payload: MatchBroadcastEvent): Promise<void>;
  subscribe(
    matchId: string,
    handler: BallEventHandler
  ): Promise<() => Promise<void>>;
  close?(): Promise<void>;
}

export class RedisEventBus implements EventBus {
  private handlers = new Map<string, Set<BallEventHandler>>();
  private initialized = false;

  constructor(
    private readonly pub: Redis,
    private readonly sub: Redis
  ) {}

  private channel(matchId: string): string {
    return `match:${matchId}:balls`;
  }

  private ensureListener(): void {
    if (this.initialized) return;
    this.initialized = true;
    this.sub.on("message", (channel, message) => {
      const set = this.handlers.get(channel);
      if (!set || set.size === 0) return;
      try {
        const payload = JSON.parse(message) as MatchBroadcastEvent;
        for (const handler of set) {
          handler(payload);
        }
      } catch (err) {
        console.error("Failed to parse pub/sub message:", err);
      }
    });
  }

  async publish(
    matchId: string,
    payload: MatchBroadcastEvent
  ): Promise<void> {
    await this.pub.publish(this.channel(matchId), JSON.stringify(payload));
  }

  async subscribe(
    matchId: string,
    handler: BallEventHandler
  ): Promise<() => Promise<void>> {
    this.ensureListener();
    const ch = this.channel(matchId);
    let set = this.handlers.get(ch);
    if (!set) {
      set = new Set();
      this.handlers.set(ch, set);
      await this.sub.subscribe(ch);
    }
    set.add(handler);

    return async () => {
      const current = this.handlers.get(ch);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.handlers.delete(ch);
        await this.sub.unsubscribe(ch);
      }
    };
  }
}

export class InMemoryEventBus implements EventBus {
  private emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(100);
  }

  async publish(
    matchId: string,
    payload: MatchBroadcastEvent
  ): Promise<void> {
    this.emitter.emit(`match:${matchId}:balls`, payload);
  }

  async subscribe(
    matchId: string,
    handler: BallEventHandler
  ): Promise<() => Promise<void>> {
    const ch = `match:${matchId}:balls`;
    this.emitter.on(ch, handler);
    return async () => {
      this.emitter.off(ch, handler);
    };
  }
}
