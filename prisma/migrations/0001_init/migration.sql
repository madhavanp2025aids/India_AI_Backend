-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('fan', 'admin');
CREATE TYPE "MatchStatus" AS ENUM ('scheduled', 'live', 'completed');
CREATE TYPE "CycleStatus" AS ENUM ('active', 'completed');
CREATE TYPE "ChatStatus" AS ENUM ('visible', 'flagged', 'hidden');

-- CreateTable: users
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'fan',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateTable: matches
CREATE TABLE "matches" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "team_a" TEXT NOT NULL,
    "team_b" TEXT NOT NULL,
    "status" "MatchStatus" NOT NULL DEFAULT 'scheduled',
    "overs_limit" INTEGER NOT NULL DEFAULT 20,
    "current_cycle" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "matches_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "matches_overs_limit_check" CHECK ("overs_limit" > 0),
    CONSTRAINT "matches_current_cycle_check" CHECK ("current_cycle" >= 1)
);
CREATE INDEX "matches_status_idx" ON "matches"("status");

-- CreateTable: match_cycles
CREATE TABLE "match_cycles" (
    "id" TEXT NOT NULL,
    "match_id" TEXT NOT NULL,
    "cycle_number" INTEGER NOT NULL,
    "status" "CycleStatus" NOT NULL DEFAULT 'active',
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMP(3),
    CONSTRAINT "match_cycles_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "match_cycles_cycle_number_check" CHECK ("cycle_number" >= 1),
    CONSTRAINT "match_cycles_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "match_cycles_match_id_cycle_number_key" ON "match_cycles"("match_id", "cycle_number");
CREATE INDEX "match_cycles_match_id_status_idx" ON "match_cycles"("match_id", "status");

-- CreateTable: balls
CREATE TABLE "balls" (
    "id" TEXT NOT NULL,
    "match_id" TEXT NOT NULL,
    "cycle_id" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "innings" INTEGER NOT NULL,
    "over" INTEGER NOT NULL,
    "ball_in_over" INTEGER NOT NULL,
    "runs" INTEGER NOT NULL DEFAULT 0,
    "extras" INTEGER NOT NULL DEFAULT 0,
    "extra_type" TEXT,
    "is_wicket" BOOLEAN NOT NULL DEFAULT false,
    "wicket_type" TEXT,
    "striker" TEXT NOT NULL,
    "non_striker" TEXT NOT NULL,
    "bowler" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "balls_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "balls_seq_check" CHECK ("seq" >= 1),
    CONSTRAINT "balls_innings_check" CHECK ("innings" IN (1, 2)),
    CONSTRAINT "balls_over_check" CHECK ("over" >= 0),
    CONSTRAINT "balls_ball_in_over_check" CHECK ("ball_in_over" >= 1),
    CONSTRAINT "balls_runs_check" CHECK ("runs" >= 0),
    CONSTRAINT "balls_extras_check" CHECK ("extras" >= 0),
    CONSTRAINT "balls_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "balls_cycle_id_fkey" FOREIGN KEY ("cycle_id") REFERENCES "match_cycles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "balls_match_id_seq_key" ON "balls"("match_id", "seq");
CREATE INDEX "balls_match_id_seq_idx" ON "balls"("match_id", "seq");
CREATE INDEX "balls_match_id_cycle_id_innings_over_idx" ON "balls"("match_id", "cycle_id", "innings", "over");

-- CreateTable: commentary
CREATE TABLE "commentary" (
    "id" TEXT NOT NULL,
    "match_id" TEXT NOT NULL,
    "ball_id" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "commentary_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "commentary_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "commentary_ball_id_fkey" FOREIGN KEY ("ball_id") REFERENCES "balls"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "commentary_ball_id_key" ON "commentary"("ball_id");
CREATE INDEX "commentary_match_id_seq_idx" ON "commentary"("match_id", "seq");

-- CreateTable: predictions
CREATE TABLE "predictions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "match_id" TEXT NOT NULL,
    "cycle_id" TEXT NOT NULL,
    "innings" INTEGER NOT NULL,
    "over" INTEGER NOT NULL,
    "predicted_runs" INTEGER NOT NULL,
    "actual_runs" INTEGER,
    "points" INTEGER NOT NULL DEFAULT 0,
    "is_correct" BOOLEAN,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settled_at" TIMESTAMP(3),
    CONSTRAINT "predictions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "predictions_innings_check" CHECK ("innings" IN (1, 2)),
    CONSTRAINT "predictions_over_check" CHECK ("over" >= 0),
    CONSTRAINT "predictions_predicted_runs_check" CHECK ("predicted_runs" >= 0),
    CONSTRAINT "predictions_points_check" CHECK ("points" >= 0),
    CONSTRAINT "predictions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "predictions_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "predictions_cycle_id_fkey" FOREIGN KEY ("cycle_id") REFERENCES "match_cycles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "predictions_user_id_match_id_cycle_id_innings_over_key" ON "predictions"("user_id", "match_id", "cycle_id", "innings", "over");
CREATE INDEX "predictions_match_id_cycle_id_points_idx" ON "predictions"("match_id", "cycle_id", "points" DESC);
CREATE INDEX "predictions_user_id_match_id_idx" ON "predictions"("user_id", "match_id");

-- CreateTable: chat_messages
CREATE TABLE "chat_messages" (
    "id" TEXT NOT NULL,
    "match_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "status" "ChatStatus" NOT NULL DEFAULT 'visible',
    "moderation_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chat_messages_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "chat_messages_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "chat_messages_match_id_created_at_idx" ON "chat_messages"("match_id", "created_at");
CREATE INDEX "chat_messages_match_id_status_created_at_idx" ON "chat_messages"("match_id", "status", "created_at");
CREATE INDEX "chat_messages_user_id_idx" ON "chat_messages"("user_id");

-- CreateTable: innings_summaries
CREATE TABLE "innings_summaries" (
    "id" TEXT NOT NULL,
    "match_id" TEXT NOT NULL,
    "cycle_id" TEXT NOT NULL,
    "innings" INTEGER NOT NULL,
    "summary" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "innings_summaries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "innings_summaries_innings_check" CHECK ("innings" IN (1, 2)),
    CONSTRAINT "innings_summaries_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "innings_summaries_cycle_id_fkey" FOREIGN KEY ("cycle_id") REFERENCES "match_cycles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "innings_summaries_match_id_cycle_id_innings_key" ON "innings_summaries"("match_id", "cycle_id", "innings");

-- CreateTable: push_subscriptions
CREATE TABLE "push_subscriptions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "push_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "push_subscriptions_endpoint_key" ON "push_subscriptions"("endpoint");
CREATE INDEX "push_subscriptions_user_id_idx" ON "push_subscriptions"("user_id");
