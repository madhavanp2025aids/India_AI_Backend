import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load backend/.env first, then root .env if present (falls back to process.env in Docker/CI)
dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().default("http://localhost:3000"),
  DATABASE_URL: z
    .string()
    .min(1)
    .default("postgresql://krikbuzz:krikbuzz_secret@localhost:5432/krikbuzz_live?schema=public"),
  REDIS_URL: z.string().min(1).default("redis://localhost:6379"),
  JWT_SECRET: z.string().min(1).default("dev-secret-change-in-production"),
  ADMIN_EMAIL: z.string().email().default("admin@krikbuzz.live"),
  ADMIN_PASSWORD: z.string().min(6).default("admin123456"),
  ADMIN_NAME: z.string().min(1).default("Krikbuzz Admin"),
  GROQ_API_KEY: z.string().optional(),
});

export const env = envSchema.parse(process.env);

export function requireGroqApiKey(): string {
  if (!env.GROQ_API_KEY) {
    throw new Error("GROQ_API_KEY is not configured in environment variables");
  }
  return env.GROQ_API_KEY;
}
