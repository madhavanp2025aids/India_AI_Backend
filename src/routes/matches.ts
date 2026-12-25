import { Router } from "express";
import { z } from "zod";
import {
  askRequestSchema,
  askResponseSchema,
  ballsResponseSchema,
  chatHistoryResponseSchema,
  createChatSchema,
  createPredictionSchema,
  leaderboardResponseSchema,
  matchesResponseSchema,
} from "../shared.js";
import { DEMO_MATCH_CONFIG } from "../data/demoMatchScript.js";
import { pickAskQuery, type AiPickQueryFn } from "../domain/aiServices.js";
import { answerApprovedQueryWithProof } from "../domain/matchStats.js";
import type { RoomStore } from "../lib/roomStore.js";
import {
  escapeHtml,
  moderateChatMessage,
  type AiModerationFn,
} from "../domain/moderation.js";
import { isOverLocked } from "../domain/predictions.js";
import { computeScorecard } from "../domain/scoring.js";
import type {
  CommentaryStore,
  InningsSummaryStore,
} from "../lib/aiStores.js";
import type { ChatRateLimiter, ChatStore } from "../lib/chatStore.js";
import type { EventBus } from "../lib/eventBus.js";
import type { MatchStore } from "../lib/matchStore.js";
import {
  DuplicatePredictionError,
  type PredictionStore,
} from "../lib/predictionStore.js";
import {
  requireAdmin,
  requireAuth,
  type AuthenticatedRequest,
} from "../middleware/auth.js";
import type { MatchSimulator } from "../services/simulator.js";

const sinceQuerySchema = z.object({
  since: z.coerce.number().int().min(0).default(0),
});

export function createMatchesRouter(
  matchStore: MatchStore,
  simulator: MatchSimulator,
  predictionStore: PredictionStore,
  chatDeps: {
    chatStore: ChatStore;
    chatRateLimiter: ChatRateLimiter;
    eventBus: EventBus;
    aiModerate?: AiModerationFn;
  },
  aiDeps?: {
    commentaryStore?: CommentaryStore;
    summaryStore?: InningsSummaryStore;
    aiPickQuery?: AiPickQueryFn;
    roomStore?: RoomStore;
  }
) {
  const router = Router();

  router.get("/", async (_req, res) => {
    const matches = await matchStore.listMatches();
    const payload = matchesResponseSchema.parse({ matches });
    res.status(200).json(payload);
  });

  router.get("/:id", async (req, res) => {
    const match = await matchStore.getMatchById(req.params.id);
    if (!match) {
      res.status(404).json({ error: "Match not found" });
      return;
    }

    const cycle = await matchStore.getOrCreateActiveCycle(match.id);
    const cycleBalls = await matchStore.getBallsForCycle(match.id, cycle.id);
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
      {
        ...DEMO_MATCH_CONFIG,
        teamA: match.teamA,
        teamB: match.teamB,
        oversLimit: match.oversLimit,
      }
    );

    res.status(200).json({
      match,
      cycle,
      scorecard,
      balls: cycleBalls,
    });
  });

  router.get("/:id/balls", async (req, res) => {
    const match = await matchStore.getMatchById(req.params.id);
    if (!match) {
      res.status(404).json({ error: "Match not found" });
      return;
    }

    const parsedQuery = sinceQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      res.status(400).json({
        error: "Invalid since parameter",
        details: parsedQuery.error.flatten(),
      });
      return;
    }

    const balls = await matchStore.getBallsSince(
      req.params.id,
      parsedQuery.data.since
    );
    const payload = ballsResponseSchema.parse({ balls });
    res.status(200).json(payload);
  });

  router.post(
    "/:id/simulate",
    requireAuth,
    requireAdmin,
    async (req, res) => {
      const matchId = Array.isArray(req.params.id)
        ? req.params.id[0]
        : req.params.id;
      const match = await matchStore.getMatchById(matchId);
      if (!match) {
        res.status(404).json({ error: "Match not found" });
        return;
      }

      const status = await simulator.start(matchId);
      res.status(200).json({
        status,
        matchId,
      });
    }
  );

  router.get("/:id/leaderboard", async (req, res) => {
    const match = await matchStore.getMatchById(req.params.id);
    if (!match) {
      res.status(404).json({ error: "Match not found" });
      return;
    }

    const cycle = await matchStore.getOrCreateActiveCycle(match.id);
    const leaderboard = await predictionStore.getLeaderboard(match.id, cycle.id);
    const payload = leaderboardResponseSchema.parse({ leaderboard });
    res.status(200).json(payload);
  });

  router.get(
    "/:id/predictions",
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const matchId = Array.isArray(req.params.id)
        ? req.params.id[0]
        : req.params.id;
      const match = await matchStore.getMatchById(matchId);
      if (!match) {
        res.status(404).json({ error: "Match not found" });
        return;
      }

      const cycle = await matchStore.getOrCreateActiveCycle(match.id);
      const predictions = await predictionStore.findByUserAndMatch(
        req.user!.sub,
        match.id,
        cycle.id
      );
      res.status(200).json({ predictions });
    }
  );

  router.post(
    "/:id/predictions",
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const matchId = Array.isArray(req.params.id)
        ? req.params.id[0]
        : req.params.id;
      const match = await matchStore.getMatchById(matchId);
      if (!match) {
        res.status(404).json({ error: "Match not found" });
        return;
      }

      const parsed = createPredictionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: "Invalid prediction payload",
          details: parsed.error.flatten(),
        });
        return;
      }

      const cycle = await matchStore.getOrCreateActiveCycle(match.id);
      const cycleBalls = await matchStore.getBallsForCycle(match.id, cycle.id);

      if (
        isOverLocked(
          cycleBalls,
          parsed.data.innings,
          parsed.data.over,
          match.oversLimit
        )
      ) {
        res.status(409).json({
          error: "Over has already started; predictions are locked",
        });
        return;
      }

      try {
        const prediction = await predictionStore.create({
          userId: req.user!.sub,
          matchId: match.id,
          cycleId: cycle.id,
          innings: parsed.data.innings,
          over: parsed.data.over,
          bucket: parsed.data.bucket,
        });
        res.status(201).json({ prediction });
      } catch (err) {
        if (err instanceof DuplicatePredictionError) {
          res.status(409).json({ error: err.message });
          return;
        }
        throw err;
      }
    }
  );

  router.get("/:id/chat", async (req, res) => {
    const match = await matchStore.getMatchById(req.params.id);
    if (!match) {
      res.status(404).json({ error: "Match not found" });
      return;
    }

    const messages = await chatDeps.chatStore.listRecent(match.id, 50);
    const payload = chatHistoryResponseSchema.parse({ messages });
    res.status(200).json(payload);
  });

  router.post(
    "/:id/chat",
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const matchId = Array.isArray(req.params.id)
        ? req.params.id[0]
        : req.params.id;
      const match = await matchStore.getMatchById(matchId);
      if (!match) {
        res.status(404).json({ error: "Match not found" });
        return;
      }

      const parsed = createChatSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: "Invalid chat message",
          details: parsed.error.flatten(),
        });
        return;
      }

      if (!chatDeps.chatRateLimiter.allow(req.user!.sub)) {
        res.status(429).json({
          error: "You are sending messages too fast. Please wait a few seconds.",
        });
        return;
      }

      const mod = await moderateChatMessage(
        parsed.data.text,
        chatDeps.aiModerate
      );
      if (!mod.allowed) {
        res.status(422).json({ error: mod.politeMessage });
        return;
      }

      const escapedText = escapeHtml(parsed.data.text);
      const message = await chatDeps.chatStore.create({
        matchId: match.id,
        userId: req.user!.sub,
        userName: req.user!.email.split("@")[0],
        text: escapedText,
      });

      await chatDeps.eventBus.publish(match.id, {
        type: "chat",
        matchId: match.id,
        message,
      });

      res.status(201).json({ message });
    }
  );

  router.get("/:id/summaries", async (req, res) => {
    const match = await matchStore.getMatchById(req.params.id);
    if (!match) {
      res.status(404).json({ error: "Match not found" });
      return;
    }

    const cycle = await matchStore.getOrCreateActiveCycle(match.id);
    const summaries = aiDeps?.summaryStore
      ? await aiDeps.summaryStore.listByCycle(match.id, cycle.id)
      : [];
    res.status(200).json({ summaries });
  });

  router.post("/:id/ask", async (req, res) => {
    const match = await matchStore.getMatchById(req.params.id);
    if (!match) {
      res.status(404).json({ error: "Match not found" });
      return;
    }

    const parsed = askRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid question",
        details: parsed.error.flatten(),
      });
      return;
    }

    const cycle = await matchStore.getOrCreateActiveCycle(match.id);
    const cycleBalls = await matchStore.getBallsForCycle(match.id, cycle.id);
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
      {
        ...DEMO_MATCH_CONFIG,
        teamA: match.teamA,
        teamB: match.teamB,
        oversLimit: match.oversLimit,
      }
    );

    const query = await pickAskQuery(parsed.data.question, aiDeps?.aiPickQuery);
    const { answer, proofSeqs } = answerApprovedQueryWithProof(
      query,
      cycleBalls,
      scorecard
    );
    const payload = askResponseSchema.parse({ answer, proofSeqs });
    res.status(200).json(payload);
  });

  // --- Friends Room endpoints ---
  const joinRoomSchema = z.object({
    code: z.string().trim().min(4).max(12),
  });

  router.post(
    "/:id/rooms",
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const matchId = Array.isArray(req.params.id)
        ? req.params.id[0]
        : req.params.id;
      const match = await matchStore.getMatchById(matchId);
      if (!match) {
        res.status(404).json({ error: "Match not found" });
        return;
      }
      if (!aiDeps?.roomStore) {
        res.status(501).json({ error: "Friends rooms unavailable" });
        return;
      }
      const room = await aiDeps.roomStore.createRoom(match.id, req.user!.sub);
      res.status(201).json({ room });
    }
  );

  router.post(
    "/:id/rooms/join",
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const matchId = Array.isArray(req.params.id)
        ? req.params.id[0]
        : req.params.id;
      const match = await matchStore.getMatchById(matchId);
      if (!match) {
        res.status(404).json({ error: "Match not found" });
        return;
      }
      const parsed = joinRoomSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid room code" });
        return;
      }
      if (!aiDeps?.roomStore) {
        res.status(501).json({ error: "Friends rooms unavailable" });
        return;
      }
      const room = await aiDeps.roomStore.joinRoom(
        match.id,
        parsed.data.code,
        req.user!.sub
      );
      if (!room) {
        res.status(404).json({ error: "Friends room not found" });
        return;
      }
      res.status(200).json({ room });
    }
  );

  router.get("/:id/rooms/:code/leaderboard", async (req, res) => {
    const match = await matchStore.getMatchById(req.params.id);
    if (!match) {
      res.status(404).json({ error: "Match not found" });
      return;
    }
    if (!aiDeps?.roomStore) {
      res.status(501).json({ error: "Friends rooms unavailable" });
      return;
    }
    const room = await aiDeps.roomStore.getRoom(match.id, req.params.code);
    if (!room) {
      res.status(404).json({ error: "Friends room not found" });
      return;
    }
    const cycle = await matchStore.getOrCreateActiveCycle(match.id);
    const fullLeaderboard = await predictionStore.getLeaderboard(
      match.id,
      cycle.id
    );
    const memberSet = new Set(room.memberIds);
    const filtered = fullLeaderboard
      .filter((entry) => memberSet.has(entry.userId))
      .map((entry, idx) => ({ ...entry, rank: idx + 1 }));

    res.status(200).json({ room, leaderboard: filtered });
  });

  return router;
}
