import http from "node:http";
import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { DEMO_MATCH_ID } from "./data/demoMatchScript.js";
import { prisma } from "./lib/db.js";
import {
  InMemoryEventBus,
  RedisEventBus,
  type EventBus,
} from "./lib/eventBus.js";
import {
  ChatRateLimiter,
  InMemoryChatStore,
  PrismaChatStore,
  type ChatStore,
} from "./lib/chatStore.js";
import {
  InMemoryMatchStore,
  PrismaMatchStore,
  type MatchStore,
} from "./lib/matchStore.js";
import {
  InMemoryPredictionStore,
  PrismaPredictionStore,
  type PredictionStore,
} from "./lib/predictionStore.js";
import { redis } from "./lib/redis.js";
import {
  InMemorySimulatorLock,
  RedisSimulatorLock,
  type SimulatorLock,
} from "./lib/simulatorLock.js";
import {
  InMemoryUserStore,
  PrismaUserStore,
  type UserStore,
} from "./lib/userStore.js";
import {
  InMemoryCommentaryStore,
  InMemoryInningsSummaryStore,
  PrismaCommentaryStore,
  PrismaInningsSummaryStore,
  type CommentaryStore,
  type InningsSummaryStore,
} from "./lib/aiStores.js";
import { AiBackgroundQueue } from "./services/aiQueue.js";
import {
  InMemoryPushSubscriptionStore,
  PrismaPushSubscriptionStore,
  type PushSubscriptionStore,
} from "./lib/pushStore.js";
import { MatchSimulator } from "./services/simulator.js";
import { attachMatchWebSocketServer } from "./ws/matchWsServer.js";

async function createRuntimeDeps(): Promise<{
  userStore: UserStore;
  matchStore: MatchStore;
  predictionStore: PredictionStore;
  chatStore: ChatStore;
  commentaryStore: CommentaryStore;
  summaryStore: InningsSummaryStore;
  pushStore: PushSubscriptionStore;
  simulatorLock: SimulatorLock;
  eventBus: EventBus;
}> {
  const forceMemory = process.env.USE_IN_MEMORY === "true";

  if (!forceMemory) {
    try {
      await prisma.$queryRaw`SELECT 1`;
      await redis.connect();
      const pubRedis = redis.duplicate();
      const subRedis = redis.duplicate();
      return {
        userStore: new PrismaUserStore(),
        matchStore: new PrismaMatchStore(),
        predictionStore: new PrismaPredictionStore(),
        chatStore: new PrismaChatStore(),
        commentaryStore: new PrismaCommentaryStore(),
        summaryStore: new PrismaInningsSummaryStore(),
        pushStore: new PrismaPushSubscriptionStore(),
        simulatorLock: new RedisSimulatorLock(redis),
        eventBus: new RedisEventBus(pubRedis, subRedis),
      };
    } catch (err) {
      console.warn(
        "Postgres/Redis unavailable, falling back to in-memory stores for local run:",
        (err as Error).message
      );
    }
  }

  const userStore = new InMemoryUserStore();
  return {
    userStore,
    matchStore: new InMemoryMatchStore(),
    predictionStore: new InMemoryPredictionStore(userStore),
    chatStore: new InMemoryChatStore(userStore),
    commentaryStore: new InMemoryCommentaryStore(),
    summaryStore: new InMemoryInningsSummaryStore(),
    pushStore: new InMemoryPushSubscriptionStore(),
    simulatorLock: new InMemorySimulatorLock(),
    eventBus: new InMemoryEventBus(),
  };
}

async function bootstrap() {
  const {
    userStore,
    matchStore,
    predictionStore,
    chatStore,
    commentaryStore,
    summaryStore,
    pushStore,
    simulatorLock,
    eventBus,
  } = await createRuntimeDeps();

  const aiQueue = new AiBackgroundQueue(
    commentaryStore,
    summaryStore,
    eventBus
  );

  const simulator = new MatchSimulator(matchStore, simulatorLock, {
    predictionStore,
    aiQueue,
    onBall: (payload) => {
      void eventBus.publish(payload.matchId, payload);
    },
  });

  const app = createApp({
    userStore,
    matchStore,
    predictionStore,
    chatStore,
    chatRateLimiter: new ChatRateLimiter(5, 10_000),
    commentaryStore,
    summaryStore,
    pushStore,
    eventBus,
    simulatorLock,
    simulator,
  });
  const server = http.createServer(app);

  attachMatchWebSocketServer(server, { matchStore, eventBus });

  await matchStore.ensureDemoMatch();
  if (process.env.AUTO_START_DEMO !== "false") {
    await simulator.start(DEMO_MATCH_ID);
    void simulator.tick(DEMO_MATCH_ID);
  }

  server.listen(env.PORT, () => {
    console.log(`Krikbuzz Live server listening on http://localhost:${env.PORT}`);
  });
}

void bootstrap();
