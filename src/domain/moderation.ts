import { z } from "zod";
import { callGroqJson } from "../lib/groqClient.js";

const BANNED_WORDS = [
  // English
  "fuck",
  "fucking",
  "shit",
  "bitch",
  "asshole",
  "bastard",
  "motherfucker",
  "dickhead",
  "cunt",
  "slut",
  "whore",
  // Hinglish
  "chutiya",
  "madarchod",
  "bhenchod",
  "behenchod",
  "harami",
  "kamina",
  "kamine",
  "gandu",
  "bhosdike",
  "lavde",
  "randi",
  // Tanglish
  "thevdiya",
  "thevidiya",
  "punda",
  "pundai",
  "otha",
  "oombu",
  "sunni",
  "koothi",
  "poolu",
  "mayiru",
];

const BANNED_REGEX = new RegExp(
  `\\b(${BANNED_WORDS.join("|")})\\b`,
  "i"
);

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function checkWordList(text: string): {
  allowed: boolean;
  reason?: string;
} {
  const normalized = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (BANNED_REGEX.test(normalized)) {
    return {
      allowed: false,
      reason: "Matched blocked word list",
    };
  }
  return { allowed: true };
}

export const aiModerationSchema = z.object({
  allowed: z.boolean(),
  reason: z.string().optional(),
});

export type AiModerationResult = z.infer<typeof aiModerationSchema>;

export type AiModerationFn = (text: string) => Promise<AiModerationResult>;

export async function defaultAiModerate(
  text: string
): Promise<AiModerationResult> {
  return callGroqJson({
    task: "moderation",
    systemPrompt:
      'You are a cricket match chat moderator for English, Hinglish, and Tanglish fans. Block hate speech, slurs, harassment, or severe profanity. Allow normal sports banter. Reply ONLY with JSON: {"allowed": boolean, "reason": string}.',
    userPrompt: text,
    schema: aiModerationSchema,
  });
}

export const POLITE_MODERATION_MESSAGE =
  "Please keep the match chat friendly and respectful.";

export async function moderateChatMessage(
  text: string,
  aiModerate: AiModerationFn = defaultAiModerate
): Promise<{ allowed: boolean; politeMessage?: string; source: "wordlist" | "ai" | "fallback" }> {
  // 1. Word-list check always runs first
  const wordCheck = checkWordList(text);
  if (!wordCheck.allowed) {
    return {
      allowed: false,
      politeMessage: POLITE_MODERATION_MESSAGE,
      source: "wordlist",
    };
  }

  // 2. AI moderation (falls back gracefully if Groq is down or unconfigured)
  try {
    const aiResult = await aiModerate(text);
    if (!aiResult.allowed) {
      return {
        allowed: false,
        politeMessage: POLITE_MODERATION_MESSAGE,
        source: "ai",
      };
    }
    return { allowed: true, source: "ai" };
  } catch {
    return { allowed: true, source: "fallback" };
  }
}
