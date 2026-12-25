import type { ChatMessageRecord } from "../shared.js";
import { prisma } from "./db.js";
import type { UserStore } from "./userStore.js";

export interface ChatStore {
  create(input: {
    matchId: string;
    userId: string;
    userName: string;
    text: string;
  }): Promise<ChatMessageRecord>;
  listRecent(matchId: string, limit?: number): Promise<ChatMessageRecord[]>;
}

export class PrismaChatStore implements ChatStore {
  async create(input: {
    matchId: string;
    userId: string;
    userName: string;
    text: string;
  }): Promise<ChatMessageRecord> {
    const row = await prisma.chatMessage.create({
      data: {
        matchId: input.matchId,
        userId: input.userId,
        content: input.text,
        status: "visible",
      },
      include: { user: { select: { name: true } } },
    });

    return {
      id: row.id,
      matchId: row.matchId,
      userId: row.userId,
      userName: row.user.name,
      text: row.content,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async listRecent(
    matchId: string,
    limit = 50
  ): Promise<ChatMessageRecord[]> {
    const rows = await prisma.chatMessage.findMany({
      where: { matchId, status: "visible" },
      orderBy: { createdAt: "desc" },
      take: limit,
      include: { user: { select: { name: true } } },
    });

    return rows.reverse().map((row) => ({
      id: row.id,
      matchId: row.matchId,
      userId: row.userId,
      userName: row.user.name,
      text: row.content,
      createdAt: row.createdAt.toISOString(),
    }));
  }
}

export class InMemoryChatStore implements ChatStore {
  private messages: ChatMessageRecord[] = [];
  private counter = 0;

  constructor(private readonly userStore?: UserStore) {}

  async create(input: {
    matchId: string;
    userId: string;
    userName: string;
    text: string;
  }): Promise<ChatMessageRecord> {
    this.counter += 1;
    const user = this.userStore
      ? await this.userStore.findById(input.userId)
      : null;
    const record: ChatMessageRecord = {
      id: `chat_${this.counter}`,
      matchId: input.matchId,
      userId: input.userId,
      userName: user?.name ?? input.userName,
      text: input.text,
      createdAt: new Date().toISOString(),
    };
    this.messages.push(record);
    return record;
  }

  async listRecent(
    matchId: string,
    limit = 50
  ): Promise<ChatMessageRecord[]> {
    return this.messages
      .filter((m) => m.matchId === matchId)
      .slice(-limit);
  }
}

export class ChatRateLimiter {
  private timestamps = new Map<string, number[]>();

  constructor(
    private readonly maxMessages = 5,
    private readonly windowMs = 10_000
  ) {}

  allow(userId: string, now = Date.now()): boolean {
    const cutoff = now - this.windowMs;
    const list = (this.timestamps.get(userId) ?? []).filter((t) => t > cutoff);
    if (list.length >= this.maxMessages) {
      this.timestamps.set(userId, list);
      return false;
    }
    list.push(now);
    this.timestamps.set(userId, list);
    return true;
  }
}
