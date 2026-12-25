import { z } from "zod";

export const healthResponseSchema = z.object({
  status: z.literal("ok"),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const userRoleSchema = z.enum(["fan", "admin"]);
export type UserRole = z.infer<typeof userRoleSchema>;

export const signupRequestSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(6).max(128),
  name: z.string().trim().min(1).max(100),
});
export type SignupRequest = z.infer<typeof signupRequestSchema>;

export const loginRequestSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(128),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const publicUserSchema = z.object({
  id: z.string(),
  email: z.string().email(),
  name: z.string(),
  role: userRoleSchema,
  createdAt: z.string().optional(),
});
export type PublicUser = z.infer<typeof publicUserSchema>;

export const authResponseSchema = z.object({
  token: z.string().min(1),
  user: publicUserSchema,
});
export type AuthResponse = z.infer<typeof authResponseSchema>;

export const extraTypeSchema = z.enum(["wide", "no_ball", "bye", "leg_bye"]);
export type ExtraType = z.infer<typeof extraTypeSchema>;

export const ballRecordSchema = z.object({
  id: z.string(),
  matchId: z.string(),
  cycleId: z.string(),
  seq: z.number().int().min(1),
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1),
  ballInOver: z.number().int().min(1),
  runs: z.number().int().min(0),
  extras: z.number().int().min(0),
  extraType: extraTypeSchema.nullable(),
  isWicket: z.boolean(),
  wicketType: z.string().nullable(),
  striker: z.string(),
  nonStriker: z.string(),
  bowler: z.string(),
  createdAt: z.string(),
});
export type BallRecord = z.infer<typeof ballRecordSchema>;

export const ballsResponseSchema = z.object({
  balls: z.array(ballRecordSchema),
});
export type BallsResponse = z.infer<typeof ballsResponseSchema>;

export const matchSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  teamA: z.string(),
  teamB: z.string(),
  status: z.enum(["scheduled", "live", "completed"]),
  oversLimit: z.number().int().positive(),
  currentCycle: z.number().int().min(1),
});
export type MatchSummary = z.infer<typeof matchSummarySchema>;

export const matchesResponseSchema = z.object({
  matches: z.array(matchSummarySchema),
});
export type MatchesResponse = z.infer<typeof matchesResponseSchema>;

export const predictionBucketSchema = z.enum(["0-5", "6-10", "11+"]);
export type PredictionBucket = z.infer<typeof predictionBucketSchema>;

export const createPredictionSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1),
  bucket: predictionBucketSchema,
});
export type CreatePredictionInput = z.infer<typeof createPredictionSchema>;

export const predictionRecordSchema = z.object({
  id: z.string(),
  userId: z.string(),
  matchId: z.string(),
  cycleId: z.string(),
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1),
  bucket: predictionBucketSchema,
  actualRuns: z.number().int().min(0).nullable(),
  points: z.number().int().min(0),
  isCorrect: z.boolean().nullable(),
  createdAt: z.string(),
  settledAt: z.string().nullable(),
});
export type PredictionRecord = z.infer<typeof predictionRecordSchema>;

export const leaderboardEntrySchema = z.object({
  rank: z.number().int().min(1),
  userId: z.string(),
  name: z.string(),
  points: z.number().int().min(0),
  correctCount: z.number().int().min(0),
  totalPredictions: z.number().int().min(0),
});
export type LeaderboardEntry = z.infer<typeof leaderboardEntrySchema>;

export const leaderboardResponseSchema = z.object({
  leaderboard: z.array(leaderboardEntrySchema),
});
export type LeaderboardResponse = z.infer<typeof leaderboardResponseSchema>;

export const MAX_CHAT_LENGTH = 300;

export const createChatSchema = z.object({
  text: z.string().trim().min(1, "Message cannot be empty").max(MAX_CHAT_LENGTH),
});
export type CreateChatInput = z.infer<typeof createChatSchema>;

export const chatMessageRecordSchema = z.object({
  id: z.string(),
  matchId: z.string(),
  userId: z.string(),
  userName: z.string(),
  text: z.string(),
  createdAt: z.string(),
});
export type ChatMessageRecord = z.infer<typeof chatMessageRecordSchema>;

export const chatHistoryResponseSchema = z.object({
  messages: z.array(chatMessageRecordSchema),
});
export type ChatHistoryResponse = z.infer<typeof chatHistoryResponseSchema>;

export const askRequestSchema = z.object({
  question: z.string().trim().min(1, "Question cannot be empty").max(300),
});
export type AskRequest = z.infer<typeof askRequestSchema>;

export const askResponseSchema = z.object({
  answer: z.string(),
  proofSeqs: z.array(z.number().int().min(1)).optional(),
});
export type AskResponse = z.infer<typeof askResponseSchema>;

export const approvedAskQuerySchema = z.enum([
  "top_scorer",
  "best_bowler",
  "score",
  "run_rate",
  "fours_and_sixes",
  "last_over",
  "partnership",
  "unsupported",
]);
export type ApprovedAskQuery = z.infer<typeof approvedAskQuerySchema>;
