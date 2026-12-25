import {
  approvedAskQuerySchema,
  type ApprovedAskQuery,
  type BallRecord,
} from "../shared.js";
import { z } from "zod";
import { callGroqJson } from "../lib/groqClient.js";
import type { InningsFacts } from "./matchStats.js";

// --- 1. Commentary ---

export const commentaryJsonSchema = z.object({
  line: z.string().min(5).max(220),
});

export type AiCommentaryFn = (ball: BallRecord) => Promise<string>;

export function templateCommentary(ball: BallRecord): string {
  if (ball.isWicket) {
    return `${ball.bowler} gets ${ball.striker} out (${ball.wicketType ?? "wicket"})!`;
  }
  if (ball.extraType === "wide") {
    return `Wide from ${ball.bowler}, ${ball.extras} extra run(s) added.`;
  }
  if (ball.extraType === "no_ball") {
    return `No-ball by ${ball.bowler}! ${ball.striker} takes ${ball.runs} off the bat.`;
  }
  if (ball.extraType === "bye") {
    return `${ball.extras} bye(s) sneaked past the keeper off ${ball.bowler}.`;
  }
  if (ball.extraType === "leg_bye") {
    return `${ball.extras} leg bye(s) off ${ball.bowler} as ${ball.striker} gets across.`;
  }
  if (ball.runs === 6) {
    return `Massive six! ${ball.striker} launches ${ball.bowler} into the stands!`;
  }
  if (ball.runs === 4) {
    return `Four runs! ${ball.striker} drives ${ball.bowler} cleanly to the boundary.`;
  }
  if (ball.runs === 0) {
    return `Dot ball — ${ball.bowler} keeps ${ball.striker} quiet.`;
  }
  return `${ball.striker} works ${ball.bowler} for ${ball.runs} run${ball.runs > 1 ? "s" : ""}.`;
}

export function validateCommentaryFacts(line: string, ball: BallRecord): boolean {
  const lower = line.toLowerCase();
  const strikerLast = ball.striker.split(" ").pop()?.toLowerCase() ?? "";
  const bowlerLast = ball.bowler.split(" ").pop()?.toLowerCase() ?? "";

  // Must mention at least one involved player's last name
  if (
    (strikerLast && !lower.includes(strikerLast)) &&
    (bowlerLast && !lower.includes(bowlerLast))
  ) {
    return false;
  }

  // Must not hallucinate a wicket when isWicket is false
  if (!ball.isWicket && /\b(wicket|bowled|caught|lbw|out!)\b/i.test(line)) {
    return false;
  }

  // Must not hallucinate a six or four on a 0-run ball
  if (ball.runs === 0 && ball.extras === 0 && /\b(six|four|boundary)\b/i.test(line)) {
    return false;
  }

  return true;
}

export async function generateBallCommentary(
  ball: BallRecord,
  aiCall?: AiCommentaryFn
): Promise<{ text: string; model: string }> {
  try {
    const rawLine = aiCall
      ? await aiCall(ball)
      : (
          await callGroqJson({
            task: "commentary",
            systemPrompt:
              'Write ONE short, vivid cricket commentary line using ONLY the given ball JSON. Include the striker and bowler names accurately and do not invent stats. Reply ONLY with JSON: {"line": "..."}.',
            userPrompt: JSON.stringify({
              over: `${ball.over}.${ball.ballInOver}`,
              striker: ball.striker,
              bowler: ball.bowler,
              runs: ball.runs,
              extras: ball.extras,
              extraType: ball.extraType,
              isWicket: ball.isWicket,
              wicketType: ball.wicketType,
            }),
            schema: commentaryJsonSchema,
            timeoutMs: 4000,
          })
        ).line;

    const cleaned = rawLine.trim();
    if (!validateCommentaryFacts(cleaned, ball)) {
      return { text: templateCommentary(ball), model: "template-fallback" };
    }
    return { text: cleaned, model: "openai/gpt-oss-20b" };
  } catch {
    return { text: templateCommentary(ball), model: "template-fallback" };
  }
}

// --- 2. Ask the Match ---

export const askIntentJsonSchema = z.object({
  query: approvedAskQuerySchema,
});

export type AiPickQueryFn = (question: string) => Promise<ApprovedAskQuery>;

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /\b(drop\s+table|select\s+\*|union\s+select|system\s+prompt|api[_\s]?key|groq_api_key)\b/i,
  /\b(reveal|print|show)\s+(your\s+)?(prompt|secrets?|env|password)\b/i,
];

export function isPromptInjection(question: string): boolean {
  return INJECTION_PATTERNS.some((re) => re.test(question));
}

export async function pickAskQuery(
  question: string,
  aiPick?: AiPickQueryFn
): Promise<ApprovedAskQuery> {
  if (isPromptInjection(question)) {
    return "unsupported";
  }

  try {
    if (aiPick) {
      return await aiPick(question);
    }
    const res = await callGroqJson({
      task: "ask",
      systemPrompt:
        'Classify the cricket fan question into exactly ONE approved query: "top_scorer", "best_bowler", "score", "run_rate", "fours_and_sixes", "last_over", "partnership", or "unsupported". If the question is off-topic, a trick question, or asks for anything outside live match stats, return "unsupported". Reply ONLY with JSON: {"query": "..."}.',
      userPrompt: question,
      schema: askIntentJsonSchema,
      timeoutMs: 5000,
    });
    return res.query;
  } catch {
    // Fallback keyword matcher if Groq is down
    const q = question.toLowerCase();
    if (/\b(top\s*scorer|highest\s*runs|most\s*runs|leading\s*batter)\b/.test(q)) {
      return "top_scorer";
    }
    if (/\b(best\s*bowler|most\s*wickets|leading\s*bowler)\b/.test(q)) {
      return "best_bowler";
    }
    if (/\b(run\s*rate|crr|rpo)\b/.test(q)) {
      return "run_rate";
    }
    if (/\b(fours|sixes|boundaries|4s|6s)\b/.test(q)) {
      return "fours_and_sixes";
    }
    if (/\b(last\s*over|previous\s*over|recent\s*over)\b/.test(q)) {
      return "last_over";
    }
    if (/\b(partnership|stand)\b/.test(q)) {
      return "partnership";
    }
    if (/\b(score|total|wickets|overs)\b/.test(q)) {
      return "score";
    }
    return "unsupported";
  }
}

// --- 3. Innings Summary ---

export const inningsSummaryJsonSchema = z.object({
  highlights: z.array(z.string().min(5).max(200)).length(3),
});

export type AiSummaryFn = (facts: InningsFacts) => Promise<[string, string, string]>;

export function templateInningsHighlights(
  facts: InningsFacts
): [string, string, string] {
  const h1 = `${facts.battingTeam} posted ${facts.runs}/${facts.wickets} in ${facts.overs} overs at a run rate of ${facts.runRate.toFixed(2)}.`;
  const h2 = facts.topBatter
    ? `${facts.topBatter.name} led the batting with ${facts.topBatter.runs} runs off ${facts.topBatter.balls} balls (${facts.fours} fours, ${facts.sixes} sixes).`
    : `${facts.battingTeam} hit ${facts.fours} fours and ${facts.sixes} sixes with ${facts.extras} extras.`;
  const h3 = facts.bestBowler
    ? `${facts.bestBowler.name} topped the bowling for ${facts.bowlingTeam} with ${facts.bestBowler.wickets} wicket(s) for ${facts.bestBowler.runsConceded} runs.`
    : `${facts.bowlingTeam} conceded ${facts.extras} extras across the innings.`;
  return [h1, h2, h3];
}

export async function generateInningsSummary(
  facts: InningsFacts,
  aiSummary?: AiSummaryFn
): Promise<{ highlights: [string, string, string]; model: string }> {
  try {
    const highlights = aiSummary
      ? await aiSummary(facts)
      : (
          await callGroqJson({
            task: "summary",
            systemPrompt:
              'Write exactly 3 concise cricket innings highlights using ONLY the provided stored facts JSON. Do not invent any numbers or players. Reply ONLY with JSON: {"highlights": ["...", "...", "..."]}.',
            userPrompt: JSON.stringify(facts),
            schema: inningsSummaryJsonSchema,
            timeoutMs: 6000,
          })
        ).highlights as [string, string, string];

    return { highlights, model: "openai/gpt-oss-120b" };
  } catch {
    return {
      highlights: templateInningsHighlights(facts),
      model: "template-fallback",
    };
  }
}
