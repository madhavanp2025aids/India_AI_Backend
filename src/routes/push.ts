import { Router } from "express";
import { z } from "zod";
import type { PushSubscriptionStore } from "../lib/pushStore.js";
import {
  requireAuth,
  type AuthenticatedRequest,
} from "../middleware/auth.js";

const subscribeSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
});

const unsubscribeSchema = z.object({
  endpoint: z.string().url(),
});

export function createPushRouter(pushStore: PushSubscriptionStore) {
  const router = Router();

  router.get(
    "/status",
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const subs = await pushStore.listByUser(req.user!.sub);
      res.status(200).json({
        subscribed: subs.length > 0,
        count: subs.length,
      });
    }
  );

  router.post(
    "/subscribe",
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const parsed = subscribeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid push subscription" });
        return;
      }

      const sub = await pushStore.upsert({
        userId: req.user!.sub,
        endpoint: parsed.data.endpoint,
        p256dh: parsed.data.keys.p256dh,
        auth: parsed.data.keys.auth,
      });
      res.status(201).json({ subscribed: true, id: sub.id });
    }
  );

  router.delete(
    "/subscribe",
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const parsed = unsubscribeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid endpoint" });
        return;
      }

      await pushStore.removeByEndpoint(req.user!.sub, parsed.data.endpoint);
      res.status(200).json({ subscribed: false });
    }
  );

  return router;
}
