import cors from "cors";
import express from "express";
import { healthResponseSchema } from "./shared.js";
import { env } from "./config/env.js";
import type { AiPickQueryFn } from "./domain/aiServices.js";
import type { AiModerationFn } from "./domain/moderation.js";
import {
  PrismaCommentaryStore,
  PrismaInningsSummaryStore,
  type CommentaryStore,
  type InningsSummaryStore,
} from "./lib/aiStores.js";
import {
  ChatRateLimiter,
  PrismaChatStore,
  type ChatStore,
} from "./lib/chatStore.js";
import { InMemoryEventBus, type EventBus } from "./lib/eventBus.js";
import { PrismaMatchStore, type MatchStore } from "./lib/matchStore.js";
import {
  PrismaPredictionStore,
  type PredictionStore,
} from "./lib/predictionStore.js";
import { redis } from "./lib/redis.js";
import {
  RedisSimulatorLock,
  type SimulatorLock,
} from "./lib/simulatorLock.js";
import {
  PrismaPushSubscriptionStore,
  type PushSubscriptionStore,
} from "./lib/pushStore.js";
import { InMemoryRoomStore, type RoomStore } from "./lib/roomStore.js";
import { PrismaUserStore, type UserStore } from "./lib/userStore.js";
import { createAdminRouter } from "./routes/admin.js";
import { createAuthRouter } from "./routes/auth.js";
import { createMatchesRouter } from "./routes/matches.js";
import { createPushRouter } from "./routes/push.js";
import { MatchSimulator } from "./services/simulator.js";

export interface AppDependencies {
  userStore?: UserStore;
  matchStore?: MatchStore;
  predictionStore?: PredictionStore;
  chatStore?: ChatStore;
  chatRateLimiter?: ChatRateLimiter;
  commentaryStore?: CommentaryStore;
  summaryStore?: InningsSummaryStore;
  roomStore?: RoomStore;
  pushStore?: PushSubscriptionStore;
  eventBus?: EventBus;
  aiModerate?: AiModerationFn;
  aiPickQuery?: AiPickQueryFn;
  simulatorLock?: SimulatorLock;
  simulator?: MatchSimulator;
  loginRateLimitMax?: number;
}

export function createApp(deps: AppDependencies = {}) {
  const app = express();
  const userStore = deps.userStore ?? new PrismaUserStore();
  const matchStore = deps.matchStore ?? new PrismaMatchStore();
  const predictionStore = deps.predictionStore ?? new PrismaPredictionStore();
  const chatStore = deps.chatStore ?? new PrismaChatStore();
  const chatRateLimiter = deps.chatRateLimiter ?? new ChatRateLimiter(5, 10_000);
  const commentaryStore = deps.commentaryStore ?? new PrismaCommentaryStore();
  const summaryStore = deps.summaryStore ?? new PrismaInningsSummaryStore();
  const roomStore = deps.roomStore ?? new InMemoryRoomStore();
  const pushStore = deps.pushStore ?? new PrismaPushSubscriptionStore();
  const eventBus = deps.eventBus ?? new InMemoryEventBus();
  const simulatorLock = deps.simulatorLock ?? new RedisSimulatorLock(redis);
  const simulator =
    deps.simulator ??
    new MatchSimulator(matchStore, simulatorLock, { predictionStore });

  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      credentials: true,
    })
  );
  app.use(express.json());

  app.get("/api/health", (_req, res) => {
    const payload = healthResponseSchema.parse({ status: "ok" });
    res.status(200).json(payload);
  });

  app.use(
    "/api/auth",
    createAuthRouter(userStore, {
      loginRateLimitMax: deps.loginRateLimitMax,
    })
  );

  app.use("/api/admin", createAdminRouter());
  app.use("/api/push", createPushRouter(pushStore));
  app.use(
    "/api/matches",
    createMatchesRouter(
      matchStore,
      simulator,
      predictionStore,
      {
        chatStore,
        chatRateLimiter,
        eventBus,
        aiModerate: deps.aiModerate,
      },
      {
        commentaryStore,
        summaryStore,
        aiPickQuery: deps.aiPickQuery,
        roomStore,
      }
    )
  );

  return app;
}
