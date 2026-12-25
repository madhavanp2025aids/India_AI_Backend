import type { BallRecord } from "../shared.js";
import { prisma } from "./db.js";

export interface CommentaryRecord {
  id: string;
  matchId: string;
  ballId: string;
  seq: number;
  text: string;
  model: string;
  createdAt: string;
}

export interface InningsSummaryRecord {
  id: string;
  matchId: string;
  cycleId: string;
  innings: number;
  highlights: [string, string, string];
  model: string;
  createdAt: string;
}

export function scriptedBallKey(ball: BallRecord): string {
  return [
    ball.innings,
    ball.over,
    ball.ballInOver,
    ball.runs,
    ball.extras,
    ball.extraType ?? "none",
    ball.isWicket ? "W" : "0",
    ball.striker,
    ball.bowler,
  ].join("|");
}

export interface CommentaryStore {
  getCachedForScriptedBall(key: string): Promise<{ text: string; model: string } | null>;
  save(input: {
    matchId: string;
    ballId: string;
    seq: number;
    scriptKey: string;
    text: string;
    model: string;
  }): Promise<CommentaryRecord>;
  listByMatch(matchId: string): Promise<CommentaryRecord[]>;
}

export interface InningsSummaryStore {
  findByCycleInnings(
    matchId: string,
    cycleId: string,
    innings: number
  ): Promise<InningsSummaryRecord | null>;
  save(input: {
    matchId: string;
    cycleId: string;
    innings: number;
    highlights: [string, string, string];
    model: string;
  }): Promise<InningsSummaryRecord>;
  listByCycle(matchId: string, cycleId: string): Promise<InningsSummaryRecord[]>;
}

export class PrismaCommentaryStore implements CommentaryStore {
  private scriptCache = new Map<string, { text: string; model: string }>();

  async getCachedForScriptedBall(
    key: string
  ): Promise<{ text: string; model: string } | null> {
    return this.scriptCache.get(key) ?? null;
  }

  async save(input: {
    matchId: string;
    ballId: string;
    seq: number;
    scriptKey: string;
    text: string;
    model: string;
  }): Promise<CommentaryRecord> {
    this.scriptCache.set(input.scriptKey, {
      text: input.text,
      model: input.model,
    });
    const row = await prisma.commentary.create({
      data: {
        matchId: input.matchId,
        ballId: input.ballId,
        seq: input.seq,
        text: input.text,
        model: input.model,
      },
    });
    return {
      id: row.id,
      matchId: row.matchId,
      ballId: row.ballId,
      seq: row.seq,
      text: row.text,
      model: row.model,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async listByMatch(matchId: string): Promise<CommentaryRecord[]> {
    const rows = await prisma.commentary.findMany({
      where: { matchId },
      orderBy: { seq: "asc" },
    });
    return rows.map((r) => ({
      id: r.id,
      matchId: r.matchId,
      ballId: r.ballId,
      seq: r.seq,
      text: r.text,
      model: r.model,
      createdAt: r.createdAt.toISOString(),
    }));
  }
}

export class InMemoryCommentaryStore implements CommentaryStore {
  private items: CommentaryRecord[] = [];
  private scriptCache = new Map<string, { text: string; model: string }>();
  private counter = 0;

  async getCachedForScriptedBall(
    key: string
  ): Promise<{ text: string; model: string } | null> {
    return this.scriptCache.get(key) ?? null;
  }

  async save(input: {
    matchId: string;
    ballId: string;
    seq: number;
    scriptKey: string;
    text: string;
    model: string;
  }): Promise<CommentaryRecord> {
    this.scriptCache.set(input.scriptKey, {
      text: input.text,
      model: input.model,
    });
    this.counter += 1;
    const rec: CommentaryRecord = {
      id: `comm_${this.counter}`,
      matchId: input.matchId,
      ballId: input.ballId,
      seq: input.seq,
      text: input.text,
      model: input.model,
      createdAt: new Date().toISOString(),
    };
    this.items.push(rec);
    return rec;
  }

  async listByMatch(matchId: string): Promise<CommentaryRecord[]> {
    return this.items
      .filter((c) => c.matchId === matchId)
      .sort((a, b) => a.seq - b.seq);
  }
}

export class PrismaInningsSummaryStore implements InningsSummaryStore {
  async findByCycleInnings(
    matchId: string,
    cycleId: string,
    innings: number
  ): Promise<InningsSummaryRecord | null> {
    const row = await prisma.inningsSummary.findUnique({
      where: {
        matchId_cycleId_innings: { matchId, cycleId, innings },
      },
    });
    if (!row) return null;
    return {
      id: row.id,
      matchId: row.matchId,
      cycleId: row.cycleId,
      innings: row.innings,
      highlights: JSON.parse(row.summary) as [string, string, string],
      model: row.model,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async save(input: {
    matchId: string;
    cycleId: string;
    innings: number;
    highlights: [string, string, string];
    model: string;
  }): Promise<InningsSummaryRecord> {
    const row = await prisma.inningsSummary.upsert({
      where: {
        matchId_cycleId_innings: {
          matchId: input.matchId,
          cycleId: input.cycleId,
          innings: input.innings,
        },
      },
      update: {},
      create: {
        matchId: input.matchId,
        cycleId: input.cycleId,
        innings: input.innings,
        summary: JSON.stringify(input.highlights),
        model: input.model,
      },
    });
    return {
      id: row.id,
      matchId: row.matchId,
      cycleId: row.cycleId,
      innings: row.innings,
      highlights: JSON.parse(row.summary) as [string, string, string],
      model: row.model,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async listByCycle(
    matchId: string,
    cycleId: string
  ): Promise<InningsSummaryRecord[]> {
    const rows = await prisma.inningsSummary.findMany({
      where: { matchId, cycleId },
      orderBy: { innings: "asc" },
    });
    return rows.map((row) => ({
      id: row.id,
      matchId: row.matchId,
      cycleId: row.cycleId,
      innings: row.innings,
      highlights: JSON.parse(row.summary) as [string, string, string],
      model: row.model,
      createdAt: row.createdAt.toISOString(),
    }));
  }
}

export class InMemoryInningsSummaryStore implements InningsSummaryStore {
  private items: InningsSummaryRecord[] = [];
  private counter = 0;

  async findByCycleInnings(
    matchId: string,
    cycleId: string,
    innings: number
  ): Promise<InningsSummaryRecord | null> {
    return (
      this.items.find(
        (s) =>
          s.matchId === matchId && s.cycleId === cycleId && s.innings === innings
      ) ?? null
    );
  }

  async save(input: {
    matchId: string;
    cycleId: string;
    innings: number;
    highlights: [string, string, string];
    model: string;
  }): Promise<InningsSummaryRecord> {
    const existing = await this.findByCycleInnings(
      input.matchId,
      input.cycleId,
      input.innings
    );
    if (existing) return existing;
    this.counter += 1;
    const rec: InningsSummaryRecord = {
      id: `sum_${this.counter}`,
      matchId: input.matchId,
      cycleId: input.cycleId,
      innings: input.innings,
      highlights: input.highlights,
      model: input.model,
      createdAt: new Date().toISOString(),
    };
    this.items.push(rec);
    return rec;
  }

  async listByCycle(
    matchId: string,
    cycleId: string
  ): Promise<InningsSummaryRecord[]> {
    return this.items
      .filter((s) => s.matchId === matchId && s.cycleId === cycleId)
      .sort((a, b) => a.innings - b.innings);
  }
}
