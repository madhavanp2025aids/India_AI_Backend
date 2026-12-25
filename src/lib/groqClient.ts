import { z } from "zod";
import { env } from "../config/env.js";
import { AI_CONFIG, type AiTask } from "../config/models.js";

export interface GroqJsonCallOptions<T> {
  task: AiTask;
  systemPrompt: string;
  userPrompt: string;
  schema: z.ZodType<T>;
  timeoutMs?: number;
}

export async function callGroqJson<T>(
  options: GroqJsonCallOptions<T>
): Promise<T> {
  const apiKey = env.GROQ_API_KEY;
  if (!apiKey) {
    throw new Error("GROQ_API_KEY is not configured");
  }

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? 6000
  );

  try {
    const res = await fetch(`${AI_CONFIG.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: AI_CONFIG.models[options.task],
        reasoning_effort: AI_CONFIG.reasoningEffort,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: options.systemPrompt },
          { role: "user", content: options.userPrompt },
        ],
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`Groq API error: HTTP ${res.status}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error("Groq API returned empty content");
    }

    const parsedJson: unknown = JSON.parse(content);
    return options.schema.parse(parsedJson);
  } finally {
    clearTimeout(timer);
  }
}
