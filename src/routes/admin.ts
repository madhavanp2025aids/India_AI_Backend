import { Router } from "express";
import {
  requireAdmin,
  requireAuth,
  type AuthenticatedRequest,
} from "../middleware/auth.js";

export function createAdminRouter() {
  const router = Router();

  router.use(requireAuth, requireAdmin);

  router.get("/status", (req: AuthenticatedRequest, res) => {
    res.status(200).json({
      status: "ok",
      role: req.user?.role,
    });
  });

  return router;
}
