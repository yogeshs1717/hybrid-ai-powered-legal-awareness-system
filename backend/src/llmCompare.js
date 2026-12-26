"use strict";

const axios = require("axios");
const config = require("./config");

const PROVIDER_DEFS = {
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

const VALID_PROVIDER_IDS = Object.keys(PROVIDER_DEFS);
const VALID_LANGUAGES = {
  en: "English",
  kn: "Kannada",
  hi: "Hindi",
};

function buildSystemPrompt(language = "en") {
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

function isKeyUnconfigured(value) {
  if (typeof value !== "string") return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  return trimmed.startsWith("your_");
}

function getEffectiveEnv() {
  if (process.env.LLM_SKIP_DOTENV_RELOAD === "1") {
    return process.env;
  }
  // Read backend/.env dynamically so updates to keys/models take effect
  // immediately without requiring a manual server restart.
  return { ...process.env, ...config.readBackendDotenv() };
}

function getProviderConfig(providerId) {
  const def = PROVIDER_DEFS[providerId];
  if (!def) return null;
  const env = getEffectiveEnv();
  const apiKey = (env[def.envKey] || "").trim();
  const model = (env[def.envModelKey] || "").trim() || def.defaultModel;
  return {
    ...def,
    apiKey,
    model,
    configured: !isKeyUnconfigured(apiKey),
  };
}

function listProviderStatuses() {
  return VALID_PROVIDER_IDS.map((id) => {
    const cfg = getProviderConfig(id);
    return {
      provider: cfg.id,
      label: cfg.label,
      displayName: cfg.displayName,
      model: cfg.model,
      configured: cfg.configured,
    };
  });
}

function extractAxiosErrorMessage(err, providerLabel) {
  const status = err?.response?.status;
  const apiMsg =
    err?.response?.data?.error?.message ||
    err?.response?.data?.message ||
    err?.response?.data?.error;
  if (typeof apiMsg === "string" && apiMsg.trim()) {
    const safeMsg = apiMsg.trim().slice(0, 220);
    return status ? `${providerLabel} API (${status}): ${safeMsg}` : safeMsg;
  }
  if (err?.code === "ECONNABORTED") {
    return `${providerLabel} request timed out after 25s.`;
  }
  return status
    ? `${providerLabel} API returned HTTP ${status}.`
    : `${providerLabel} request failed.`;
}

async function callGemini(cfg, query, language, timeoutMs) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    cfg.model
  )}:generateContent`;
  const res = await axios.post(
    url,
    {
      systemInstruction: { parts: [{ text: buildSystemPrompt(language) }] },
      contents: [{ role: "user", parts: [{ text: query }] }],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 1000,
      },
    },
    {
      timeout: timeoutMs,
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": cfg.apiKey,
      },
    }
  );
  const parts = res.data?.candidates?.[0]?.content?.parts;
  const text = Array.isArray(parts)
    ? parts
        .filter((p) => !p?.thought && typeof p?.text === "string")
        .map((p) => p.text)
        .join("")
        .trim()
    : "";
  if (!text) {
    throw new Error("Gemini returned an empty response.");
  }
  return text;
}

async function callOpenAI(cfg, query, language, timeoutMs) {
  const res = await axios.post(
    "https://api.openai.com/v1/chat/completions",
    {
      model: cfg.model,
      messages: [
        { role: "system", content: buildSystemPrompt(language) },
        { role: "user", content: query },
      ],
      max_completion_tokens: 1000,
    },
    {
      timeout: timeoutMs,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.apiKey}`,
      },
    }
  );
  const content = res.data?.choices?.[0]?.message?.content;
  const text = typeof content === "string" ? content.trim() : "";
  if (!text) {
    throw new Error("OpenAI returned an empty response.");
  }
  return text;
}

async function callAnthropic(cfg, query, language, timeoutMs) {
  const res = await axios.post(
    "https://api.anthropic.com/v1/messages",
    {
      model: cfg.model,
      max_tokens: 1000,
      temperature: 0.2,
      system: buildSystemPrompt(language),
      messages: [{ role: "user", content: query }],
    },
    {
      timeout: timeoutMs,
      headers: {
        "Content-Type": "application/json",
        "x-api-key": cfg.apiKey,
        "anthropic-version": "2023-06-01",
      },
    }
  );
  const blocks = res.data?.content;
  const text = Array.isArray(blocks)
    ? blocks
        .filter((b) => b?.type === "text" && typeof b?.text === "string")
        .map((b) => b.text)
        .join("\n")
        .trim()
    : "";
  if (!text) {
    throw new Error("Anthropic returned an empty response.");
  }
  return text;
}

async function callOpenRouter(cfg, query, language, timeoutMs) {
  const res = await axios.post(
    "https://openrouter.ai/api/v1/chat/completions",
    {
      model: cfg.model,
      messages: [
        { role: "system", content: buildSystemPrompt(language) },
        { role: "user", content: query },
      ],
      max_tokens: 1000,
    },
    {
      timeout: timeoutMs,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.apiKey}`,
        "HTTP-Referer": "https://legallens.shreeharsha.online",
        "X-Title": "LegalLens",
      },
    }
  );
  const content = res.data?.choices?.[0]?.message?.content;
  const text = typeof content === "string" ? content.trim() : "";
  if (!text) {
    throw new Error("OpenRouter returned an empty response.");
  }
  return text;
}

const CALLERS = {
  gemini: callGemini,
  openai: callOpenAI,
  anthropic: callAnthropic,
  openrouter: callOpenRouter,
};

function createLlmComparer({ callers = CALLERS, timeoutMs = config.llmTimeoutMs } = {}) {
  return {
    getProviders() {
      return listProviderStatuses();
    },

    async compareOne({ provider, query, language = "en" }) {
      const cfg = getProviderConfig(provider);
      if (!cfg) {
        const err = new Error("Unsupported provider.");
        err.statusCode = 400;
        throw err;
      }

      if (!cfg.configured) {
        const err = new Error(
          `${cfg.displayName} API key is not configured. Replace the placeholder in .env to enable it.`
        );
        err.statusCode = 503;
        throw err;
      }

      const started = Date.now();
      try {
        const response = await callers[provider](cfg, query, language, timeoutMs);
        return {
          provider: cfg.id,
          model: cfg.model,
          response,
          latencyMs: Date.now() - started,
        };
      } catch (err) {
        const wrapped = new Error(extractAxiosErrorMessage(err, cfg.displayName));
        wrapped.statusCode = err?.code === "ECONNABORTED" ? 504 : 502;
        wrapped.latencyMs = Date.now() - started;
        throw wrapped;
      }
    },
  };
}

module.exports = {
  PROVIDER_DEFS,
  VALID_PROVIDER_IDS,
  VALID_LANGUAGES,
  buildSystemPrompt,
  isKeyUnconfigured,
  getProviderConfig,
  listProviderStatuses,
  createLlmComparer,
};
