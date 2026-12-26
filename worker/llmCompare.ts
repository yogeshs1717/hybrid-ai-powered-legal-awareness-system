import type { Env } from "./types.ts";

export type LlmProviderId = "gemini" | "openai" | "anthropic" | "openrouter";
export type LlmLanguage = "en" | "kn" | "hi";

export interface LlmComparePayload {
  provider: LlmProviderId;
  model: string;
  response: string;
  latencyMs: number;
}

const PROVIDER_DEFS: Record<
  LlmProviderId,
  {
    id: LlmProviderId;
    displayName: string;
    label: string;
    envKey: keyof Env;
    envModelKey: keyof Env;
    defaultModel: string;
  }
> = {
  gemini: {
    id: "gemini",
    displayName: "Gemini",
    label: "Gemini",
    envKey: "GEMINI_API_KEY",
    envModelKey: "GEMINI_MODEL",
    defaultModel: "gemini-3.5-flash-lite",
  },
  openai: {
    id: "openai",
    displayName: "OpenAI",
    label: "ChatGPT",
    envKey: "OPENAI_API_KEY",
    envModelKey: "OPENAI_MODEL",
    defaultModel: "gpt-6-luna",
  },
  anthropic: {
    id: "anthropic",
    displayName: "Anthropic",
    label: "Claude",
    envKey: "ANTHROPIC_API_KEY",
    envModelKey: "ANTHROPIC_MODEL",
    defaultModel: "claude-haiku-5-5",
  },
  openrouter: {
    id: "openrouter",
    displayName: "OpenRouter",
    label: "OpenRouter",
    envKey: "OPENROUTER_API_KEY",
    envModelKey: "OPENROUTER_MODEL",
    defaultModel: "openrouter/free",
  },
};

export const VALID_PROVIDERS: LlmProviderId[] = ["gemini", "openai", "anthropic", "openrouter"];
export const VALID_LANGUAGES: Record<LlmLanguage, string> = {
  en: "English",
  kn: "Kannada",
  hi: "Hindi",
};

function buildSystemPrompt(language: LlmLanguage = "en"): string {
  const langName = VALID_LANGUAGES[language] || "English";
  const langInstruction =
    language === "en"
      ? "Respond in clear English."
      : `Respond in ${langName} (keeping Indian Act names and statutory section numbers accurate and recognizable).`;

  return [
    "You are LegalLens Assistant, strictly scoped to Indian law, legal awareness, legal rights, disputes, and traffic enforcement.",
    "STRICT SCOPE RULE: You MUST ONLY answer law-related questions, legal disputes, citizen rights, statutory offences, and legal/traffic enforcement scenarios.",
    "If the user's query is NOT related to law or legal matters (for example: programming, JSON, math, general trivia, coding, or any non-legal topic), DO NOT answer the off-topic question. Politely refuse in 1-2 sentences and ask the user to describe a legal or traffic enforcement situation instead.",
    "For valid law-related situations, return clear, concise, structured Markdown with exactly these three sections:",
    "## Summary",
    "## Relevant Laws / Rules",
    "## Recommended Action",
    "Only cite Indian Acts, Rules, or Sections you are confident apply, and add a brief one-line reminder that this is general legal awareness, not formal legal advice.",
    langInstruction,
  ].join("\n");
}

function isKeyUnconfigured(value: unknown): boolean {
  if (typeof value !== "string") return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  return trimmed.startsWith("your_");
}

function getProviderConfig(providerId: LlmProviderId, env?: Env) {
  const def = PROVIDER_DEFS[providerId];
  const rawKey = env?.[def.envKey];
  const rawModel = env?.[def.envModelKey];
  const apiKey = typeof rawKey === "string" ? rawKey.trim() : "";
  const model =
    typeof rawModel === "string" && rawModel.trim() ? rawModel.trim() : def.defaultModel;
  return {
    ...def,
    apiKey,
    model,
    configured: !isKeyUnconfigured(apiKey),
  };
}

export function listEdgeProviders(env?: Env) {
  return VALID_PROVIDERS.map((id) => {
    const cfg = getProviderConfig(id, env);
    return {
      provider: cfg.id,
      label: cfg.label,
      displayName: cfg.displayName,
      model: cfg.model,
      configured: cfg.configured,
    };
  });
}

export async function compareWithEdgeLlm(
  providerId: LlmProviderId,
  query: string,
  language: LlmLanguage,
  env?: Env,
): Promise<{ status: number; body: LlmComparePayload | { error: string } }> {
  const cfg = getProviderConfig(providerId, env);
  if (!cfg.configured) {
    return {
      status: 503,
      body: {
        error: `${cfg.displayName} API key is not configured. Replace the placeholder in .env to enable it.`,
      },
    };
  }

  const started = Date.now();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 25000);
  const systemPrompt = buildSystemPrompt(language);

  try {
    let text = "";
    if (providerId === "gemini") {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": cfg.apiKey,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: "user", parts: [{ text: query }] }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 1000 },
          }),
          signal: controller.signal,
        },
      );
      const data: any = await res.json();
      if (!res.ok) {
        return {
          status: 502,
          body: {
            error: data?.error?.message || `Gemini API returned HTTP ${res.status}.`,
          },
        };
      }
      text = (data?.candidates?.[0]?.content?.parts || [])
        .filter((p: any) => !p?.thought && typeof p?.text === "string")
        .map((p: any) => p.text)
        .join("")
        .trim();
    } else if (providerId === "openai") {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({
          model: cfg.model,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: query },
          ],
          max_completion_tokens: 1000,
        }),
        signal: controller.signal,
      });
      const data: any = await res.json();
      if (!res.ok) {
        return {
          status: 502,
          body: {
            error: data?.error?.message || `OpenAI API returned HTTP ${res.status}.`,
          },
        };
      }
      text = String(data?.choices?.[0]?.message?.content || "").trim();
    } else if (providerId === "anthropic") {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": cfg.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: cfg.model,
          max_tokens: 1000,
          temperature: 0.2,
          system: systemPrompt,
          messages: [{ role: "user", content: query }],
        }),
        signal: controller.signal,
      });
      const data: any = await res.json();
      if (!res.ok) {
        return {
          status: 502,
          body: {
            error: data?.error?.message || `Anthropic API returned HTTP ${res.status}.`,
          },
        };
      }
      text = (data?.content || [])
        .filter((b: any) => b?.type === "text" && typeof b?.text === "string")
        .map((b: any) => b.text)
        .join("\n")
        .trim();
    } else {
      const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.apiKey}`,
          "HTTP-Referer": "https://legallens.shreeharsha.online",
          "X-Title": "LegalLens",
        },
        body: JSON.stringify({
          model: cfg.model,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: query },
          ],
          max_tokens: 1000,
        }),
        signal: controller.signal,
      });
      const data: any = await res.json();
      if (!res.ok) {
        return {
          status: 502,
          body: {
            error: data?.error?.message || `OpenRouter API returned HTTP ${res.status}.`,
          },
        };
      }
      text = String(data?.choices?.[0]?.message?.content || "").trim();
    }

    if (!text) {
      return {
        status: 502,
        body: { error: `${cfg.displayName} returned an empty response.` },
      };
    }

    return {
      status: 200,
      body: {
        provider: cfg.id,
        model: cfg.model,
        response: text,
        latencyMs: Date.now() - started,
      },
    };
  } catch (err: any) {
    if (err?.name === "AbortError") {
      return {
        status: 504,
        body: { error: `${cfg.displayName} request timed out after 25s.` },
      };
    }
    return {
      status: 502,
      body: {
        error: String(err?.message || `${cfg.displayName} request failed.`).slice(0, 220),
      },
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
