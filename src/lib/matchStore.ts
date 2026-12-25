import type { BallRecord, ExtraType, MatchSummary } from "../shared.js";
import { DEMO_MATCH_CONFIG, DEMO_MATCH_ID } from "../data/demoMatchScript.js";
import { prisma } from "./db.js";

export interface MatchCycleRecord {
  id: string;
  matchId: string;
  cycleNumber: number;
  status: "active" | "completed";
}

export interface AppendBallInput {
  matchId: string;
  cycleId: string;
  seq: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  runs: number;
  extras: number;
  extraType: ExtraType | null;
  isWicket: boolean;
  wicketType: string | null;
  striker: string;
  nonStriker: string;
  bowler: string;
}

export interface MatchStore {
  ensureDemoMatch(): Promise<MatchSummary>;
  listMatches(): Promise<MatchSummary[]>;
  getMatchById(id: string): Promise<MatchSummary | null>;
  getOrCreateActiveCycle(matchId: string): Promise<MatchCycleRecord>;
  startNewCycle(matchId: string): Promise<MatchCycleRecord>;
  getNextSeq(matchId: string): Promise<number>;
  appendBall(input: AppendBallInput): Promise<BallRecord>;
  getBallsSince(matchId: string, sinceSeq: number): Promise<BallRecord[]>;
  getBallsForCycle(matchId: string, cycleId: string): Promise<BallRecord[]>;
}

function toBallRecord(row: {
  id: string;
  matchId: string;
  cycleId: string;
  seq: number;
  innings: number;
  over: number;
  ballInOver: number;
  runs: number;
  extras: number;
  extraType: string | null;
  isWicket: boolean;
  wicketType: string | null;
  striker: string;
  nonStriker: string;
  bowler: string;
  createdAt: Date;
}): BallRecord {
  return {
    id: row.id,
    matchId: row.matchId,
    cycleId: row.cycleId,
    seq: row.seq,
    innings: row.innings,
    over: row.over,
    ballInOver: row.ballInOver,
    runs: row.runs,
    extras: row.extras,
    extraType: (row.extraType as ExtraType | null) ?? null,
    isWicket: row.isWicket,
    wicketType: row.wicketType,
    striker: row.striker,
    nonStriker: row.nonStriker,
    bowler: row.bowler,
    createdAt: row.createdAt.toISOString(),
  };
}

export class PrismaMatchStore implements MatchStore {
  async ensureDemoMatch(): Promise<MatchSummary> {
    const existing = await prisma.match.findUnique({
      where: { id: DEMO_MATCH_ID },
    });
    if (existing) {
      return existing;
    }

    const created = await prisma.match.create({
      data: {
        id: DEMO_MATCH_ID,
        title: DEMO_MATCH_CONFIG.title,
        teamA: DEMO_MATCH_CONFIG.teamA,
        teamB: DEMO_MATCH_CONFIG.teamB,
        status: "live",
        oversLimit: DEMO_MATCH_CONFIG.oversLimit,
        currentCycle: 1,
        cycles: {
          create: {
            cycleNumber: 1,
            status: "active",
          },
        },
      },
    });
    return created;
  }

  async listMatches(): Promise<MatchSummary[]> {
    return prisma.match.findMany({
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        title: true,
        teamA: true,
        teamB: true,
        status: true,
        oversLimit: true,
        currentCycle: true,
      },
    });
  }

  async getMatchById(id: string): Promise<MatchSummary | null> {
    return prisma.match.findUnique({
      where: { id },
      select: {
        id: true,
        title: true,
        teamA: true,
        teamB: true,
        status: true,
        oversLimit: true,
        currentCycle: true,
      },
    });
  }

  async getOrCreateActiveCycle(matchId: string): Promise<MatchCycleRecord> {
    const active = await prisma.matchCycle.findFirst({
      where: { matchId, status: "active" },
      orderBy: { cycleNumber: "desc" },
    });
    if (active) {
      return {
        id: active.id,
        matchId: active.matchId,
        cycleNumber: active.cycleNumber,
        status: active.status,
      };
    }

    const match = await prisma.match.findUniqueOrThrow({ where: { id: matchId } });
    const created = await prisma.matchCycle.create({
      data: {
        matchId,
        cycleNumber: match.currentCycle,
        status: "active",
      },
    });
    return {
      id: created.id,
      matchId: created.matchId,
      cycleNumber: created.cycleNumber,
      status: created.status,
    };
  }

  async startNewCycle(matchId: string): Promise<MatchCycleRecord> {
    return prisma.$transaction(async (tx) => {
      await tx.matchCycle.updateMany({
        where: { matchId, status: "active" },
        data: { status: "completed", endedAt: new Date() },
      });

      const updatedMatch = await tx.match.update({
        where: { id: matchId },
        data: { currentCycle: { increment: 1 }, status: "live" },
      });

      const cycle = await tx.matchCycle.create({
        data: {
          matchId,
          cycleNumber: updatedMatch.currentCycle,
          status: "active",
        },
      });

      return {
        id: cycle.id,
        matchId: cycle.matchId,
        cycleNumber: cycle.cycleNumber,
        status: cycle.status,
      };
    });
  }

  async getNextSeq(matchId: string): Promise<number> {
    const agg = await prisma.ball.aggregate({
      where: { matchId },
      _max: { seq: true },
    });
    return (agg._max.seq ?? 0) + 1;
  }

  async appendBall(input: AppendBallInput): Promise<BallRecord> {
    const row = await prisma.ball.create({
      data: {
        matchId: input.matchId,
        cycleId: input.cycleId,
        seq: input.seq,
        innings: input.innings,
        over: input.over,
        ballInOver: input.ballInOver,
        runs: input.runs,
        extras: input.extras,
        extraType: input.extraType,
        isWicket: input.isWicket,
        wicketType: input.wicketType,
        striker: input.striker,
        nonStriker: input.nonStriker,
        bowler: input.bowler,
      },
    });
    return toBallRecord(row);
  }

  async getBallsSince(matchId: string, sinceSeq: number): Promise<BallRecord[]> {
    const rows = await prisma.ball.findMany({
      where: { matchId, seq: { gt: sinceSeq } },
      orderBy: { seq: "asc" },
    });
    return rows.map(toBallRecord);
  }

  async getBallsForCycle(
    matchId: string,
    cycleId: string
  ): Promise<BallRecord[]> {
    const rows = await prisma.ball.findMany({
      where: { matchId, cycleId },
      orderBy: { seq: "asc" },
    });
    return rows.map(toBallRecord);
  }
}

export class InMemoryMatchStore implements MatchStore {
  private matches = new Map<string, MatchSummary>();
  private cycles = new Map<string, MatchCycleRecord[]>();
  private balls: BallRecord[] = [];
  private counter = 0;

  async ensureDemoMatch(): Promise<MatchSummary> {
    const existing = this.matches.get(DEMO_MATCH_ID);
    if (existing) return existing;

    const match: MatchSummary = {
      id: DEMO_MATCH_ID,
      title: DEMO_MATCH_CONFIG.title,
      teamA: DEMO_MATCH_CONFIG.teamA,
      teamB: DEMO_MATCH_CONFIG.teamB,
      status: "live",
      oversLimit: DEMO_MATCH_CONFIG.oversLimit,
      currentCycle: 1,
    };
    this.matches.set(match.id, match);
    this.cycles.set(match.id, [
      {
        id: "cycle_1",
        matchId: match.id,
        cycleNumber: 1,
        status: "active",
      },
    ]);
    return match;
  }

  async listMatches(): Promise<MatchSummary[]> {
    return Array.from(this.matches.values());
  }

  async getMatchById(id: string): Promise<MatchSummary | null> {
    return this.matches.get(id) ?? null;
  }

  async getOrCreateActiveCycle(matchId: string): Promise<MatchCycleRecord> {
    const list = this.cycles.get(matchId) ?? [];
    const active = [...list].reverse().find((c) => c.status === "active");
    if (active) return active;

    const match = this.matches.get(matchId);
    if (!match) throw new Error(`Match ${matchId} not found`);
    const cycle: MatchCycleRecord = {
      id: `cycle_${match.currentCycle}`,
      matchId,
      cycleNumber: match.currentCycle,
      status: "active",
    };
    list.push(cycle);
    this.cycles.set(matchId, list);
    return cycle;
  }

  async startNewCycle(matchId: string): Promise<MatchCycleRecord> {
    const match = this.matches.get(matchId);
    if (!match) throw new Error(`Match ${matchId} not found`);

    const list = this.cycles.get(matchId) ?? [];
    for (const c of list) {
      if (c.status === "active") c.status = "completed";
    }

    match.currentCycle += 1;
    const cycle: MatchCycleRecord = {
      id: `cycle_${match.currentCycle}`,
      matchId,
      cycleNumber: match.currentCycle,
      status: "active",
    };
    list.push(cycle);
    this.cycles.set(matchId, list);
    return cycle;
  }

  async getNextSeq(matchId: string): Promise<number> {
    let maxSeq = 0;
    for (const b of this.balls) {
      if (b.matchId === matchId && b.seq > maxSeq) {
        maxSeq = b.seq;
      }
    }
    return maxSeq + 1;
  }

  async appendBall(input: AppendBallInput): Promise<BallRecord> {
    const duplicate = this.balls.find(
      (b) => b.matchId === input.matchId && b.seq === input.seq
    );
    if (duplicate) {
      throw new Error(`Duplicate (match_id, seq): (${input.matchId}, ${input.seq})`);
    }
    this.counter += 1;
    const record: BallRecord = {
      id: `ball_${this.counter}`,
      matchId: input.matchId,
      cycleId: input.cycleId,
      seq: input.seq,
      innings: input.innings,
      over: input.over,
      ballInOver: input.ballInOver,
      runs: input.runs,
      extras: input.extras,
      extraType: input.extraType,
      isWicket: input.isWicket,
      wicketType: input.wicketType,
      striker: input.striker,
      nonStriker: input.nonStriker,
      bowler: input.bowler,
      createdAt: new Date().toISOString(),
    };
    this.balls.push(record);
    return record;
  }

  async getBallsSince(matchId: string, sinceSeq: number): Promise<BallRecord[]> {
    return this.balls
      .filter((b) => b.matchId === matchId && b.seq > sinceSeq)
      .sort((a, b) => a.seq - b.seq);
  }

  async getBallsForCycle(
    matchId: string,
    cycleId: string
  ): Promise<BallRecord[]> {
    return this.balls
      .filter((b) => b.matchId === matchId && b.cycleId === cycleId)
      .sort((a, b) => a.seq - b.seq);
  }
}
