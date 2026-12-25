import type { BallRecord } from "../shared.js";
import {
  generateBallCommentary,
  generateInningsSummary,
  type AiCommentaryFn,
  type AiSummaryFn,
} from "../domain/aiServices.js";
import { computeInningsFacts } from "../domain/matchStats.js";
import type { MatchScorecard } from "../domain/scoring.js";
import {
  scriptedBallKey,
  type CommentaryStore,
  type InningsSummaryStore,
} from "../lib/aiStores.js";
import type { EventBus } from "../lib/eventBus.js";

export class AiBackgroundQueue {
  private pending: Promise<void>[] = [];

  constructor(
    private readonly commentaryStore: CommentaryStore,
    private readonly summaryStore: InningsSummaryStore,
    private readonly eventBus: EventBus,
    private readonly overrides: {
      aiCommentary?: AiCommentaryFn;
      aiSummary?: AiSummaryFn;
    } = {}
  ) {}

  enqueueCommentary(ball: BallRecord): void {
    const task = (async () => {
      try {
        const key = scriptedBallKey(ball);
        const cached = await this.commentaryStore.getCachedForScriptedBall(key);
        const result = cached
          ? cached
          : await generateBallCommentary(ball, this.overrides.aiCommentary);

        await this.commentaryStore.save({
          matchId: ball.matchId,
          ballId: ball.id,
          seq: ball.seq,
          scriptKey: key,
          text: result.text,
          model: result.model,
        });

        await this.eventBus.publish(ball.matchId, {
          type: "commentary",
          matchId: ball.matchId,
          seq: ball.seq,
          ballId: ball.id,
          text: result.text,
          model: result.model,
        });
      } catch (err) {
        console.error("Background commentary failed:", err);
      }
    })();

    this.track(task);
  }

  enqueueInningsSummary(
    matchId: string,
    cycleId: string,
    innings: 1 | 2,
    cycleBalls: BallRecord[],
    scorecard: MatchScorecard
  ): void {
    const task = (async () => {
      try {
        const existing = await this.summaryStore.findByCycleInnings(
          matchId,
          cycleId,
          innings
        );
        if (existing) return;

        const facts = computeInningsFacts(cycleBalls, scorecard, innings);
        if (!facts) return;

        const { highlights, model } = await generateInningsSummary(
          facts,
          this.overrides.aiSummary
        );

        await this.summaryStore.save({
          matchId,
          cycleId,
          innings,
          highlights,
          model,
        });

        await this.eventBus.publish(matchId, {
          type: "innings_summary",
          matchId,
          cycleId,
          innings,
          highlights,
          model,
        });
      } catch (err) {
        console.error("Background innings summary failed:", err);
      }
    })();

    this.track(task);
  }

  private track(p: Promise<void>): void {
    this.pending.push(p);
    void p.finally(() => {
      const idx = this.pending.indexOf(p);
      if (idx >= 0) this.pending.splice(idx, 1);
    });
  }

  async drain(): Promise<void> {
    await Promise.all([...this.pending]);
  }
}
