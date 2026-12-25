import crypto from "node:crypto";
import type { BallRecord, LeaderboardEntry } from "../shared.js";
import {
  DEMO_MATCH_CONFIG,
  DEMO_MATCH_ID,
  DEMO_SCRIPT,
} from "../data/demoMatchScript.js";
import { computeOverRuns } from "../domain/predictions.js";
import {
  computeScorecard,
  isLegalDelivery,
  type MatchScorecard,
} from "../domain/scoring.js";
import type { MatchStore } from "../lib/matchStore.js";
import type { PredictionStore } from "../lib/predictionStore.js";
import type { SimulatorLock } from "../lib/simulatorLock.js";
import type { AiBackgroundQueue } from "./aiQueue.js";

export interface SimulatorBroadcastPayload {
  type: "ball";
  seq: number;
  matchId: string;
  cycleId: string;
  cycleNumber: number;
  ball: BallRecord;
  scorecard: MatchScorecard;
  leaderboard?: LeaderboardEntry[];
  settledOver?: { innings: number; over: number; actualRuns: number };
}

export interface SimulatorOptions {
  intervalMs?: number;
  lockTtlMs?: number;
  instanceId?: string;
  predictionStore?: PredictionStore;
  aiQueue?: AiBackgroundQueue;
  onBall?: (payload: SimulatorBroadcastPayload) => void;
}

export class MatchSimulator {
  private readonly intervalMs: number;
  private readonly lockTtlMs: number;
  private readonly instanceId: string;
  private readonly predictionStore?: PredictionStore;
  private readonly aiQueue?: AiBackgroundQueue;
  private readonly onBall?: (payload: SimulatorBroadcastPayload) => void;

  private timers = new Map<string, NodeJS.Timeout>();
  private scriptIndex = new Map<string, number>();
  private running = new Set<string>();

  constructor(
    private readonly matchStore: MatchStore,
    private readonly lock: SimulatorLock,
    options: SimulatorOptions = {}
  ) {
    this.intervalMs = options.intervalMs ?? 2500;
    this.lockTtlMs = options.lockTtlMs ?? 10000;
    this.instanceId = options.instanceId ?? crypto.randomUUID();
    this.predictionStore = options.predictionStore;
    this.aiQueue = options.aiQueue;
    this.onBall = options.onBall;
  }

  isRunning(matchId: string): boolean {
    return this.running.has(matchId);
  }

  async start(matchId: string): Promise<"started" | "already_running"> {
    if (matchId !== DEMO_MATCH_ID) {
      throw new Error(`Simulator only supports match '${DEMO_MATCH_ID}'`);
    }

    if (this.running.has(matchId)) {
      return "already_running";
    }

    const acquired = await this.lock.acquire(
      matchId,
      this.instanceId,
      this.lockTtlMs
    );
    if (!acquired) {
      return "already_running";
    }

    await this.matchStore.ensureDemoMatch();
    const cycle = await this.matchStore.getOrCreateActiveCycle(matchId);
    const cycleBalls = await this.matchStore.getBallsForCycle(matchId, cycle.id);
    this.scriptIndex.set(matchId, cycleBalls.length % DEMO_SCRIPT.length);
    this.running.add(matchId);

    const timer = setInterval(() => {
      void this.tick(matchId);
    }, this.intervalMs);
    this.timers.set(matchId, timer);

    return "started";
  }

  async tick(matchId: string): Promise<SimulatorBroadcastPayload | null> {
    const renewed = await this.lock.renew(
      matchId,
      this.instanceId,
      this.lockTtlMs
    );
    if (!renewed) {
      await this.stop(matchId);
      return null;
    }

    let cycle = await this.matchStore.getOrCreateActiveCycle(matchId);
    let idx = this.scriptIndex.get(matchId) ?? 0;

    if (idx >= DEMO_SCRIPT.length) {
      // Loop finished -> start a fresh cycle with a fresh scorecard, seq keeps increasing
      cycle = await this.matchStore.startNewCycle(matchId);
      idx = 0;
    }

    const scripted = DEMO_SCRIPT[idx];
    const seq = await this.matchStore.getNextSeq(matchId);

    const ball = await this.matchStore.appendBall({
      matchId,
      cycleId: cycle.id,
      seq,
      innings: scripted.innings,
      over: scripted.over,
      ballInOver: scripted.ballInOver,
      runs: scripted.runs,
      extras: scripted.extras,
      extraType: scripted.extraType,
      isWicket: scripted.isWicket,
      wicketType: scripted.wicketType ?? null,
      striker: scripted.striker,
      nonStriker: scripted.nonStriker,
      bowler: scripted.bowler,
    });

    this.scriptIndex.set(matchId, idx + 1);

    const cycleBalls = await this.matchStore.getBallsForCycle(matchId, cycle.id);
    const scorecard = computeScorecard(
      cycleBalls.map((b) => ({
        innings: b.innings as 1 | 2,
        runs: b.runs,
        extras: b.extras,
        extraType: b.extraType,
        isWicket: b.isWicket,
        wicketType: b.wicketType,
        bowler: b.bowler,
      })),
      DEMO_MATCH_CONFIG
    );

    // Check if the over just completed (6th legal ball of this over, or innings ended)
    const activeInningsState =
      ball.innings === 2 ? scorecard.innings2 : scorecard.innings1;
    const legalBallsInOver = cycleBalls.filter(
      (b) =>
        b.innings === ball.innings &&
        b.over === ball.over &&
        isLegalDelivery(b.extraType)
    ).length;
    const overCompleted =
      (legalBallsInOver === 6 && isLegalDelivery(ball.extraType)) ||
      Boolean(activeInningsState?.isComplete);

    let leaderboard: LeaderboardEntry[] | undefined;
    let settledOver: SimulatorBroadcastPayload["settledOver"];

    if (overCompleted && this.predictionStore) {
      const actualRuns = computeOverRuns(cycleBalls, ball.innings, ball.over);
      await this.predictionStore.settleOver({
        matchId,
        cycleId: cycle.id,
        innings: ball.innings,
        over: ball.over,
        actualRuns,
      });
      leaderboard = await this.predictionStore.getLeaderboard(
        matchId,
        cycle.id
      );
      settledOver = { innings: ball.innings, over: ball.over, actualRuns };
    }

    const payload: SimulatorBroadcastPayload = {
      type: "ball",
      seq: ball.seq,
      matchId,
      cycleId: cycle.id,
      cycleNumber: cycle.cycleNumber,
      ball,
      scorecard,
      leaderboard,
      settledOver,
    };

    this.onBall?.(payload);

    // Enqueue AI commentary & innings summary in background (never blocks live feed)
    if (this.aiQueue) {
      this.aiQueue.enqueueCommentary(ball);
      if (activeInningsState?.isComplete) {
        this.aiQueue.enqueueInningsSummary(
          matchId,
          cycle.id,
          ball.innings as 1 | 2,
          cycleBalls,
          scorecard
        );
      }
    }

    return payload;
  }

  async stop(matchId: string): Promise<void> {
    const timer = this.timers.get(matchId);
    if (timer) {
      clearInterval(timer);
      this.timers.delete(matchId);
    }
    this.running.delete(matchId);
    await this.lock.release(matchId, this.instanceId);
  }
}
