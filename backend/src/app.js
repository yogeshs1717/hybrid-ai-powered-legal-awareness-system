"use strict";

const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const morgan = require("morgan");
const { v4: uuidv4 } = require("uuid");

const config = require("./config");
const { validateAnalyzeInput } = require("./validate");
const { analyzeRateLimiter, compareRateLimiter } = require("./rateLimiter");
const { buildLogRecord, logAnalysis, scenarioHash } = require("./logger");
const { createMlClient } = require("./mlClient");
const { createLlmComparer, VALID_PROVIDER_IDS, VALID_LANGUAGES } = require("./llmCompare");
const { translateText, translateArray, detectScript, translateAnalyzeResponse } = require("./translator");

// The five approved Phase 1 domains (CLAUDE.md Section 3.1). Display metadata
// only — the gateway holds no legal logic.
const DOMAINS = [
  { id: "cyber_fraud", display_name: "Cyber Fraud" },
  { id: "consumer_issues", display_name: "Consumer Issues" },
  { id: "traffic_enforcement", display_name: "Traffic Enforcement" },
  { id: "workplace_wage", display_name: "Workplace / Wage" },
  { id: "contractual_disputes", display_name: "Contractual Disputes" },
];

function buildDriverAnswerEn(mlData) {
  if (!mlData || typeof mlData !== "object") return null;
  const provisions = Array.isArray(mlData.legal_provisions) ? mlData.legal_provisions : [];
  const steps = Array.isArray(mlData.action_steps) ? mlData.action_steps : [];
  const firstProv = provisions[0];

  let shortDirectAnswer = "";
  if (mlData.is_valid_scenario === false && mlData.fallback_message) {
    shortDirectAnswer = mlData.fallback_message;
  } else if (firstProv && firstProv.simplified_explanation) {
    const sentences = String(firstProv.simplified_explanation)
      .split(/(?<=[.!?])\s+/)
      .filter(Boolean);
    shortDirectAnswer = sentences.slice(0, 2).join(" ");
  } else if (mlData.analysis?.issue?.issue_match_reason) {
    shortDirectAnswer = mlData.analysis.issue.issue_match_reason;
  } else if (mlData.clarification_question) {
    shortDirectAnswer = mlData.clarification_question;
  }

  const exactLawSections = provisions.slice(0, 4).map((p) => ({
    act: p.act || p.act_id,
    section: p.section,
    title: p.title || "",
    official_url: p.official_source?.url || null,
  }));

  const rightsSet = [];
  for (const p of provisions) {
    for (const field of ["applicability_conditions", "exceptions", "applicable_legal_elements"]) {
      if (Array.isArray(p[field])) {
        for (const item of p[field]) {
          if (typeof item === "string" && item.trim() && !rightsSet.includes(item.trim())) {
            rightsSet.push(item.trim());
          }
          if (rightsSet.length >= 3) break;
        }
      }
      if (rightsSet.length >= 3) break;
    }
    if (rightsSet.length >= 3) break;
  }

  return {
    short_direct_answer: shortDirectAnswer,
    what_to_do: steps.slice(0, 4),
    exact_law_sections: exactLawSections,
    your_rights: rightsSet,
  };
}

// App factory. `mlClient` and `llmComparer` are injectable for testing.
function createApp({ mlClient = createMlClient(), llmComparer = createLlmComparer() } = {}) {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin(origin, callback) {
        const isLocalDev =
          typeof origin === "string" &&
          /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
        if (!origin || isLocalDev || config.corsOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(null, false);
      },
      methods: ["GET", "POST", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"],
    })
  );
  app.use("/api/translate", express.json({ limit: "256kb" }));
  app.use(express.json({ limit: "16kb" }));
  app.use(morgan("tiny")); // access log: method/url/status/time — no body, no PII

  // Attach a UUID request_id to every request (CLAUDE.md Section 4.4).
  app.use((req, _res, next) => {
    req.requestId = uuidv4();
    next();
  });

  // Malformed JSON body -> 400 (input validation, not a server error).
  app.use((err, req, res, next) => {
    if (err && err.type === "entity.parse.failed") {
      return res.status(400).json({
        success: false,
        error: "invalid_input",
        detail: "Request body must be valid JSON.",
      });
    }
    return next(err);
  });

  app.get("/", (_req, res) => {
    res.json({
      success: true,
      service: "LegalLens Unified Backend & ML Gateway",
      status: "online",
      endpoints: {
        health: "/api/health",
        domains: "/api/domains",
        analyze: "/api/analyze",
      },
    });
  });

  app.get("/api/health", async (_req, res) => {
    let ml = { reachable: false };
    try {
      const r = await mlClient.health();
      ml = { reachable: r.status === 200, ...(r.data || {}) };
    } catch (_e) {
      ml = { reachable: false };
    }
    res.status(ml.reachable ? 200 : 503).json({
      success: true,
      ready: ml.reachable,
      gateway: "ok",
      ml_service: ml,
    });
  });

  app.get("/api/domains", (_req, res) => {
    res.json({ success: true, domains: DOMAINS });
  });

  // External LLM comparison availability metadata (never leaks API keys).
  app.get("/api/compare-llm/providers", (_req, res) => {
    res.json({
      success: true,
      providers: llmComparer.getProviders(),
    });
  });

  // Side-by-side LLM comparison endpoint for the exact same user situation.
  app.post("/api/compare-llm", compareRateLimiter, async (req, res) => {
    const requestId = req.requestId;
    const body = req.body || {};
    const provider =
      typeof body.provider === "string" ? body.provider.toLowerCase().trim() : "";
    const query = typeof body.query === "string" ? body.query.normalize("NFC").trim() : "";
    const rawLang =
      typeof body.language === "string" ? body.language.toLowerCase().trim() : "en";
    const language = Object.prototype.hasOwnProperty.call(VALID_LANGUAGES, rawLang)
      ? rawLang
      : null;

    if (!provider || !VALID_PROVIDER_IDS.includes(provider)) {
      return res.status(400).json({
        error: "Unsupported provider. Expected one of: gemini, openai, anthropic, openrouter.",
      });
    }

    if (!query) {
      return res.status(400).json({
        error: "Query is required and cannot be empty.",
      });
    }

    if (query.length > 3000) {
      return res.status(400).json({
        error: "Query exceeds maximum allowed length of 3000 characters.",
      });
    }

    if (!language) {
      return res.status(400).json({
        error: "Unsupported language. Expected one of: en, kn, hi.",
      });
    }

    try {
      const result = await llmComparer.compareOne({
        provider,
        query,
        language,
      });

      // Anonymized logging — never logs raw query text.
      console.log(
        JSON.stringify({
          type: "llm_compare",
          request_id: requestId,
          timestamp: new Date().toISOString(),
          provider: result.provider,
          model: result.model,
          language,
          latencyMs: result.latencyMs,
          status: 200,
          query_sha256: scenarioHash(query),
        })
      );

      res.setHeader("Content-Type", "application/json; charset=utf-8");
      return res.status(200).json(result);
    } catch (err) {
      const status = err?.statusCode || 502;
      console.log(
        JSON.stringify({
          type: "llm_compare",
          request_id: requestId,
          timestamp: new Date().toISOString(),
          provider,
          language,
          latencyMs: err?.latencyMs ?? 0,
          status,
          query_sha256: scenarioHash(query),
        })
      );
      return res.status(status).json({
        error: err?.message || "Failed to compare with external LLM.",
      });
    }
  });

  // Translation endpoint for dynamic text or structured response translation (English, Hindi, Kannada)
  app.post("/api/translate", async (req, res) => {
    const target = String(req.body?.target || req.body?.targetLang || req.body?.target_lang || "en")
      .toLowerCase()
      .trim();
    const source = String(req.body?.source || req.body?.sourceLang || req.body?.source_lang || "auto")
      .toLowerCase()
      .trim();
    const { text, texts, response } = req.body || {};

    if (response && typeof response === "object") {
      if (!["en", "hi", "kn"].includes(target)) {
        return res.status(400).json({
          success: false,
          error: "invalid_input",
          detail: "Target language must be 'en', 'hi', or 'kn'.",
        });
      }
      const translatedResponse =
        target === "en" ? response : await translateAnalyzeResponse(response, target);
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      return res.json({ success: true, translatedResponse, target });
    }

    if (!text && !Array.isArray(texts)) {
      return res.status(400).json({
        success: false,
        error: "invalid_input",
        detail: "Field 'text', 'texts', or 'response' is required.",
      });
    }

    res.setHeader("Content-Type", "application/json; charset=utf-8");
    if (text) {
      const translated = await translateText(String(text), target, source);
      return res.json({ success: true, translated, target, source });
    }

    const translated = await translateArray(texts, target, source);
    return res.json({ success: true, translated, target, source });
  });

  app.post("/api/analyze", analyzeRateLimiter, validateAnalyzeInput, async (req, res) => {
    const requestId = req.requestId;
    const scenario = req.validatedScenario;
    const explicitInputLang =
      req.body && (typeof req.body.inputLanguage === "string" || typeof req.body.language === "string")
        ? (req.body.inputLanguage || req.body.language).toLowerCase().trim()
        : null;
    const detectedScript =
      explicitInputLang && ["kn", "hi", "en"].includes(explicitInputLang)
        ? explicitInputLang
        : detectScript(scenario);

    // Output language ALWAYS defaults to English ("en"), decoupled from input language.
    // Translation to Hindi/Kannada happens only when explicitly requested.
    const explicitTarget =
      req.body && typeof req.body.targetLanguage === "string"
        ? req.body.targetLanguage.toLowerCase().trim()
        : (req.body && typeof req.body.responseLanguage === "string"
            ? req.body.responseLanguage.toLowerCase().trim()
            : "en");
    const responseLang = ["kn", "hi", "en"].includes(explicitTarget) ? explicitTarget : "en";

    // Translate-first pipeline: if input is Hindi or Kannada (or Hinglish/Kanglish),
    // translate to literal English first so ALL retrieval/reasoning runs strictly in English.
    let analysisScenario = scenario;
    const inputLanguage = detectedScript;

    if (detectedScript !== "en") {
      try {
        const engText = await translateText(scenario, "en", detectedScript);
        if (engText && engText.trim().length >= config.scenarioMinLength) {
          analysisScenario = engText.normalize("NFC").trim().slice(0, config.scenarioMaxLength);
        }
      } catch (_e) {
        // Fall back to original normalized scenario if translation fails
      }
    }

    try {
      const { status, data } = await mlClient.analyze({ scenario: analysisScenario, requestId });

      // Anonymized logging — never logs scenario text (CLAUDE.md Section 9).
      logAnalysis(
        buildLogRecord({
          requestId,
          scenario,
          statusCode: status,
          mlBody: data,
          language: inputLanguage,
        })
      );

      let finalData = data;
      if (status === 200 && data && typeof data === "object") {
        const answerEn = buildDriverAnswerEn(data);
        finalData = {
          ...data,
          original_query: scenario,
          normalized_query_en: analysisScenario,
          detected_language: inputLanguage,
          answer_en: answerEn,
        };
        if (responseLang && responseLang !== "en") {
          finalData = await translateAnalyzeResponse(finalData, responseLang);
        }
      }

      res.setHeader("Content-Type", "application/json; charset=utf-8");
      if (inputLanguage && inputLanguage !== "en") {
        res.setHeader("X-Detected-Language", inputLanguage);
      }
      if (responseLang && responseLang !== "en") {
        res.setHeader("Content-Language", responseLang);
      }
      return res.status(status).json(finalData);
    } catch (err) {
      // ML service unreachable / timed out -> 503; never fabricate a legal answer.
      logAnalysis(
        buildLogRecord({ requestId, scenario, statusCode: 503, mlBody: null, language: inputLanguage })
      );
      return res.status(503).json({
        success: false,
        request_id: requestId,
        error: "ml_service_unavailable",
        detail: "The analysis service is temporarily unavailable. Please try again.",
      });
    }
  });

  app.use((_req, res) => {
    res.status(404).json({ success: false, error: "not_found" });
  });

  return app;
}

module.exports = { createApp, DOMAINS };
