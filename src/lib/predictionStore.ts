import { Prisma } from "@prisma/client";
import type {
  LeaderboardEntry,
  PredictionBucket,
  PredictionRecord,
} from "../shared.js";
import {
  bucketToStoredInt,
  scorePrediction,
  storedIntToBucket,
} from "../domain/predictions.js";
import { prisma } from "./db.js";
import type { UserStore } from "./userStore.js";

export class DuplicatePredictionError extends Error {
  constructor() {
    super("You have already predicted this over");
    this.name = "DuplicatePredictionError";
  }
}

export interface CreatePredictionParams {
  userId: string;
  matchId: string;
  cycleId: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
}

export interface PredictionStore {
  create(params: CreatePredictionParams): Promise<PredictionRecord>;
  findByUserAndMatch(
    userId: string,
    matchId: string,
    cycleId: string
  ): Promise<PredictionRecord[]>;
  settleOver(params: {
    matchId: string;
    cycleId: string;
    innings: number;
    over: number;
    actualRuns: number;
  }): Promise<PredictionRecord[]>;
  getLeaderboard(matchId: string, cycleId: string): Promise<LeaderboardEntry[]>;
}

function toPredictionRecord(row: {
  id: string;
  userId: string;
  matchId: string;
  cycleId: string;
  innings: number;
  over: number;
  predictedRuns: number;
  actualRuns: number | null;
  points: number;
  isCorrect: boolean | null;
  createdAt: Date;
  settledAt: Date | null;
}): PredictionRecord {
  return {
    id: row.id,
    userId: row.userId,
    matchId: row.matchId,
    cycleId: row.cycleId,
    innings: row.innings,
    over: row.over,
    bucket: storedIntToBucket(row.predictedRuns),
    actualRuns: row.actualRuns,
    points: row.points,
    isCorrect: row.isCorrect,
    createdAt: row.createdAt.toISOString(),
    settledAt: row.settledAt ? row.settledAt.toISOString() : null,
  };
}

export class PrismaPredictionStore implements PredictionStore {
  async create(params: CreatePredictionParams): Promise<PredictionRecord> {
    try {
      const row = await prisma.prediction.create({
        data: {
          userId: params.userId,
          matchId: params.matchId,
          cycleId: params.cycleId,
          innings: params.innings,
          over: params.over,
          predictedRuns: bucketToStoredInt(params.bucket),
        },
      });
      return toPredictionRecord(row);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        throw new DuplicatePredictionError();
      }
      throw err;
    }
  }

  async findByUserAndMatch(
    userId: string,
    matchId: string,
    cycleId: string
  ): Promise<PredictionRecord[]> {
    const rows = await prisma.prediction.findMany({
      where: { userId, matchId, cycleId },
      orderBy: [{ innings: "asc" }, { over: "asc" }],
    });
    return rows.map(toPredictionRecord);
  }

  async settleOver(params: {
    matchId: string;
    cycleId: string;
    innings: number;
    over: number;
    actualRuns: number;
  }): Promise<PredictionRecord[]> {
    return prisma.$transaction(async (tx) => {
      const unsettled = await tx.prediction.findMany({
        where: {
          matchId: params.matchId,
          cycleId: params.cycleId,
          innings: params.innings,
          over: params.over,
          settledAt: null,
        },
      });

      const settled: PredictionRecord[] = [];
      const now = new Date();

      for (const pred of unsettled) {
        const bucket = storedIntToBucket(pred.predictedRuns);
        const { points, isCorrect } = scorePrediction(bucket, params.actualRuns);

        // Conditional update ensures each prediction is scored at most once
        const updated = await tx.prediction.updateMany({
          where: { id: pred.id, settledAt: null },
          data: {
            actualRuns: params.actualRuns,
            points,
            isCorrect,
            settledAt: now,
          },
        });

        if (updated.count === 1) {
          settled.push(
            toPredictionRecord({
              ...pred,
              actualRuns: params.actualRuns,
              points,
              isCorrect,
              settledAt: now,
            })
          );
        }
      }

      return settled;
    });
  }

  async getLeaderboard(
    matchId: string,
    cycleId: string
  ): Promise<LeaderboardEntry[]> {
    const rows = await prisma.prediction.findMany({
      where: { matchId, cycleId },
      include: { user: { select: { id: true, name: true } } },
    });

    const byUser = new Map<
      string,
      { name: string; points: number; correctCount: number; totalPredictions: number }
    >();

    for (const r of rows) {
      const entry = byUser.get(r.userId) ?? {
        name: r.user.name,
        points: 0,
        correctCount: 0,
        totalPredictions: 0,
      };
      entry.points += r.points;
      if (r.isCorrect) entry.correctCount += 1;
      entry.totalPredictions += 1;
      byUser.set(r.userId, entry);
    }

    return Array.from(byUser.entries())
      .map(([userId, v]) => ({ userId, ...v }))
      .sort(
        (a, b) =>
          b.points - a.points ||
          b.correctCount - a.correctCount ||
          a.name.localeCompare(b.name)
      )
      .map((item, idx) => ({
        rank: idx + 1,
        ...item,
      }));
  }
}

export class InMemoryPredictionStore implements PredictionStore {
  private items: PredictionRecord[] = [];
  private counter = 0;

  constructor(private readonly userStore?: UserStore) {}

  async create(params: CreatePredictionParams): Promise<PredictionRecord> {
    const existing = this.items.find(
      (p) =>
        p.userId === params.userId &&
        p.matchId === params.matchId &&
        p.cycleId === params.cycleId &&
        p.innings === params.innings &&
        p.over === params.over
    );
    if (existing) {
      throw new DuplicatePredictionError();
    }

    this.counter += 1;
    const record: PredictionRecord = {
      id: `pred_${this.counter}`,
      userId: params.userId,
      matchId: params.matchId,
      cycleId: params.cycleId,
      innings: params.innings,
      over: params.over,
      bucket: params.bucket,
      actualRuns: null,
      points: 0,
      isCorrect: null,
      createdAt: new Date().toISOString(),
      settledAt: null,
    };
    this.items.push(record);
    return { ...record };
  }

  async findByUserAndMatch(
    userId: string,
    matchId: string,
    cycleId: string
  ): Promise<PredictionRecord[]> {
    return this.items
      .filter(
        (p) => p.userId === userId && p.matchId === matchId && p.cycleId === cycleId
      )
      .sort((a, b) => a.innings - b.innings || a.over - b.over);
  }

  async settleOver(params: {
    matchId: string;
    cycleId: string;
    innings: number;
    over: number;
    actualRuns: number;
  }): Promise<PredictionRecord[]> {
    const settled: PredictionRecord[] = [];
    const now = new Date().toISOString();

    for (const p of this.items) {
      if (
        p.matchId === params.matchId &&
        p.cycleId === params.cycleId &&
        p.innings === params.innings &&
        p.over === params.over &&
        p.settledAt === null
      ) {
        const { points, isCorrect } = scorePrediction(
          p.bucket,
          params.actualRuns
        );
        p.actualRuns = params.actualRuns;
        p.points = points;
        p.isCorrect = isCorrect;
        p.settledAt = now;
        settled.push({ ...p });
      }
    }
    return settled;
  }

  async getLeaderboard(
    matchId: string,
    cycleId: string
  ): Promise<LeaderboardEntry[]> {
    const byUser = new Map<
      string,
      { name: string; points: number; correctCount: number; totalPredictions: number }
    >();

    for (const p of this.items) {
      if (p.matchId !== matchId || p.cycleId !== cycleId) continue;
      let entry = byUser.get(p.userId);
      if (!entry) {
        const user = this.userStore
          ? await this.userStore.findById(p.userId)
          : null;
        entry = {
          name: user?.name ?? p.userId,
          points: 0,
          correctCount: 0,
          totalPredictions: 0,
        };
        byUser.set(p.userId, entry);
      }
      entry.points += p.points;
      if (p.isCorrect) entry.correctCount += 1;
      entry.totalPredictions += 1;
    }

    return Array.from(byUser.entries())
      .map(([userId, v]) => ({ userId, ...v }))
      .sort(
        (a, b) =>
          b.points - a.points ||
          b.correctCount - a.correctCount ||
          a.name.localeCompare(b.name)
      )
      .map((item, idx) => ({
        rank: idx + 1,
        ...item,
      }));
  }
}
