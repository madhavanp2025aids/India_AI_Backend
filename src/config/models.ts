export type AiTask = "ask" | "summary" | "commentary" | "moderation";

export const AI_CONFIG = {
  provider: "groq" as const,
  baseUrl: "https://api.groq.com/openai/v1",
  reasoningEffort: "low" as const,
  models: {
    ask: "openai/gpt-oss-120b",
    summary: "openai/gpt-oss-120b",
    commentary: "openai/gpt-oss-20b",
    moderation: "openai/gpt-oss-20b",
  },
} as const satisfies {
  provider: "groq";
  baseUrl: string;
  reasoningEffort: "low";
  models: Record<AiTask, string>;
};
