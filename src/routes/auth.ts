import { Router } from "express";
import rateLimit from "express-rate-limit";
import {
  authResponseSchema,
  loginRequestSchema,
  signupRequestSchema,
} from "../shared.js";
import {
  hashPassword,
  signToken,
  toPublicUser,
  verifyPassword,
} from "../lib/auth.js";
import type { UserStore } from "../lib/userStore.js";

export interface AuthRouterOptions {
  loginRateLimitMax?: number;
}

export function createAuthRouter(
  userStore: UserStore,
  options: AuthRouterOptions = {}
) {
  const router = Router();

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: options.loginRateLimitMax ?? 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many login attempts, please try again later" },
  });

  router.post("/signup", async (req, res) => {
    const parsed = signupRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid signup payload",
        details: parsed.error.flatten(),
      });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    const existing = await userStore.findByEmail(email);
    if (existing) {
      res.status(409).json({ error: "Email already exists" });
      return;
    }

    const passwordHash = await hashPassword(parsed.data.password);
    // Signup can never create an admin; role is always forced to "fan"
    const user = await userStore.create({
      email,
      passwordHash,
      name: parsed.data.name,
      role: "fan",
    });

    const token = signToken(user);
    const response = authResponseSchema.parse({
      token,
      user: toPublicUser(user),
    });

    res.status(201).json(response);
  });

  router.post("/login", loginLimiter, async (req, res) => {
    const parsed = loginRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid login payload",
        details: parsed.error.flatten(),
      });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    const user = await userStore.findByEmail(email);
    if (!user) {
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }

    const valid = await verifyPassword(parsed.data.password, user.passwordHash);
    if (!valid) {
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }

    const token = signToken(user);
    const response = authResponseSchema.parse({
      token,
      user: toPublicUser(user),
    });

    res.status(200).json(response);
  });

  return router;
}
