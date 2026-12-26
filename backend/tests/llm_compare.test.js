"use strict";

process.env.LLM_SKIP_DOTENV_RELOAD = "1";

const test = require("node:test");
const assert = require("node:assert");
const request = require("supertest");
const { createApp } = require("../src/app");
const {
  createLlmComparer,
  isKeyUnconfigured,
  buildSystemPrompt,
} = require("../src/llmCompare");

const VALID_QUERY =
  "Someone called pretending to be my bank and asked for the OTP then money went.";

function withTempEnv(vars, fn) {
  const previous = {};
  for (const [k, v] of Object.entries(vars)) {
    previous[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const [k, v] of Object.entries(previous)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });
}

test("isKeyUnconfigured detects empty and 'your_' placeholder keys", () => {
  assert.strictEqual(isKeyUnconfigured(""), true);
  assert.strictEqual(isKeyUnconfigured("your_gemini_api_key_here"), true);
  assert.strictEqual(isKeyUnconfigured("your_openai_api_key_here"), true);
  assert.strictEqual(isKeyUnconfigured("your_anthropic_api_key_here"), true);
  assert.strictEqual(isKeyUnconfigured("sk-live-real-key-123"), false);
});

test("buildSystemPrompt enforces strict law-only scope and rejects non-legal queries like JSON", () => {
  const promptEn = buildSystemPrompt("en");
  assert.ok(promptEn.includes("STRICT SCOPE RULE"));
  assert.ok(promptEn.includes("JSON"));
  assert.ok(promptEn.includes("## Summary"));
  assert.ok(promptEn.includes("## Relevant Laws / Rules"));
  assert.ok(promptEn.includes("## Recommended Action"));
});

test("GET /api/compare-llm/providers lists models without exposing keys", async () => {
  await withTempEnv(
    {
      GEMINI_API_KEY: "your_gemini_api_key_here",
      OPENAI_API_KEY: "sk-real-test-key",
      ANTHROPIC_API_KEY: "",
      OPENROUTER_API_KEY: "sk-or-v1-real-key",
      GEMINI_MODEL: "gemini-3.5-flash-lite",
      OPENAI_MODEL: "gpt-6-luna",
      ANTHROPIC_MODEL: "claude-haiku-5-5",
      OPENROUTER_MODEL: "openrouter/free",
    },
    async () => {
      const app = createApp();
      const res = await request(app).get("/api/compare-llm/providers");
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.success, true);
      assert.strictEqual(res.body.providers.length, 4);

      const byId = Object.fromEntries(res.body.providers.map((p) => [p.provider, p]));
      assert.strictEqual(byId.gemini.configured, false);
      assert.strictEqual(byId.gemini.model, "gemini-3.5-flash-lite");
      assert.strictEqual(byId.openai.configured, true);
      assert.strictEqual(byId.openai.model, "gpt-6-luna");
      assert.strictEqual(byId.anthropic.configured, false);
      assert.strictEqual(byId.anthropic.model, "claude-haiku-5-5");
      assert.strictEqual(byId.openrouter.configured, true);
      assert.strictEqual(byId.openrouter.model, "openrouter/free");
      assert.ok(!JSON.stringify(res.body).includes("sk-real-test-key"));
      assert.ok(!JSON.stringify(res.body).includes("sk-or-v1-real-key"));
    }
  );
});

test("POST /api/compare-llm rejects empty query, unsupported provider, and unsupported language with HTTP 400", async () => {
  const app = createApp();

  const emptyQuery = await request(app)
    .post("/api/compare-llm")
    .send({ provider: "gemini", query: "   ", language: "en" });
  assert.strictEqual(emptyQuery.status, 400);
  assert.ok(emptyQuery.body.error);

  const badProvider = await request(app)
    .post("/api/compare-llm")
    .send({ provider: "claude", query: VALID_QUERY, language: "en" });
  assert.strictEqual(badProvider.status, 400);
  assert.ok(badProvider.body.error);

  const badLang = await request(app)
    .post("/api/compare-llm")
    .send({ provider: "gemini", query: VALID_QUERY, language: "fr" });
  assert.strictEqual(badLang.status, 400);
  assert.ok(badLang.body.error);
});

test("POST /api/compare-llm returns HTTP 503 with clear message when API key is missing or placeholder", async () => {
  await withTempEnv(
    {
      GEMINI_API_KEY: "your_gemini_api_key_here",
      OPENAI_API_KEY: "",
      ANTHROPIC_API_KEY: "your_anthropic_api_key_here",
    },
    async () => {
      const app = createApp();

      const gemRes = await request(app)
        .post("/api/compare-llm")
        .send({ provider: "gemini", query: VALID_QUERY, language: "en" });
      assert.strictEqual(gemRes.status, 503);
      assert.strictEqual(
        gemRes.body.error,
        "Gemini API key is not configured. Replace the placeholder in .env to enable it."
      );

      const oaRes = await request(app)
        .post("/api/compare-llm")
        .send({ provider: "openai", query: VALID_QUERY, language: "en" });
      assert.strictEqual(oaRes.status, 503);
      assert.strictEqual(
        oaRes.body.error,
        "OpenAI API key is not configured. Replace the placeholder in .env to enable it."
      );

      const antRes = await request(app)
        .post("/api/compare-llm")
        .send({ provider: "anthropic", query: VALID_QUERY, language: "en" });
      assert.strictEqual(antRes.status, 503);
      assert.strictEqual(
        antRes.body.error,
        "Anthropic API key is not configured. Replace the placeholder in .env to enable it."
      );

      const orRes = await request(app)
        .post("/api/compare-llm")
        .send({ provider: "openrouter", query: VALID_QUERY, language: "en" });
      assert.strictEqual(orRes.status, 503);
      assert.strictEqual(
        orRes.body.error,
        "OpenRouter API key is not configured. Replace the placeholder in .env to enable it."
      );
    }
  );
});

test("POST /api/compare-llm returns exact contract for configured provider and handles upstream errors cleanly", async () => {
  await withTempEnv(
    {
      GEMINI_KEY_UNUSED: "1",
      GEMINI_API_KEY: "real-gemini-key",
      OPENAI_API_KEY: "real-openai-key",
      OPENROUTER_API_KEY: "real-openrouter-key",
      GEMINI_MODEL: "gemini-3.5-flash-lite",
      OPENAI_MODEL: "gpt-6-luna",
      OPENROUTER_MODEL: "openrouter/free",
    },
    async () => {
      const calls = [];
      const llmComparer = createLlmComparer({
        callers: {
          gemini: async (cfg, query, language) => {
            calls.push({ provider: cfg.id, model: cfg.model, query, language });
            return "## Summary\nOTP fraud.\n## Relevant Laws / Rules\n- IT Act Section 66D\n## Recommended Action\n- Call 1930";
          },
          openai: async () => {
            const err = new Error("Rate limited");
            err.response = { status: 429, data: { error: { message: "Quota exceeded" } } };
            throw err;
          },
          anthropic: async () => "ok",
          openrouter: async (cfg, query, language) => {
            calls.push({ provider: cfg.id, model: cfg.model, query, language });
            return "## Summary\nOpenRouter response";
          },
        },
      });

      const app = createApp({ llmComparer });
      const okRes = await request(app)
        .post("/api/compare-llm")
        .send({ provider: "gemini", query: VALID_QUERY, language: "kn" });

      assert.strictEqual(okRes.status, 200);
      assert.strictEqual(okRes.body.provider, "gemini");
      assert.strictEqual(okRes.body.model, "gemini-3.5-flash-lite");
      assert.ok(okRes.body.response.includes("## Summary"));
      assert.strictEqual(typeof okRes.body.latencyMs, "number");
      assert.strictEqual(calls.length, 1);
      assert.strictEqual(calls[0].query, VALID_QUERY);
      assert.strictEqual(calls[0].language, "kn");

      const orRes = await request(app)
        .post("/api/compare-llm")
        .send({ provider: "openrouter", query: VALID_QUERY, language: "en" });
      assert.strictEqual(orRes.status, 200);
      assert.strictEqual(orRes.body.provider, "openrouter");
      assert.strictEqual(orRes.body.model, "openrouter/free");
      assert.ok(orRes.body.response.includes("OpenRouter response"));

      const errRes = await request(app)
        .post("/api/compare-llm")
        .send({ provider: "openai", query: VALID_QUERY, language: "en" });
      assert.strictEqual(errRes.status, 502);
      assert.ok(errRes.body.error.includes("Quota exceeded"));
    }
  );
});

test("POST /api/compare-llm never logs raw query text", async () => {
  await withTempEnv(
    {
      GEMINI_API_KEY: "real-gemini-key",
      GEMINI_MODEL: "gemini-2.5-flash",
    },
    async () => {
      const original = console.log;
      const lines = [];
      console.log = (...a) => lines.push(a.join(" "));
      try {
        const llmComparer = createLlmComparer({
          callers: {
            gemini: async () => "## Summary\nok",
            openai: async () => "ok",
            anthropic: async () => "ok",
          },
        });
        const app = createApp({ llmComparer });
        await request(app)
          .post("/api/compare-llm")
          .send({ provider: "gemini", query: VALID_QUERY, language: "en" });
      } finally {
        console.log = original;
      }
      const joined = lines.join("\n");
      assert.ok(!joined.includes("asked for the OTP"));
      const rec = lines
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch {
            return {};
          }
        })
        .find((o) => o.type === "llm_compare");
      assert.ok(rec, "expected an anonymized llm_compare log record");
      assert.ok(rec.query_sha256 && rec.query_sha256.length === 64);
    }
  );
});
