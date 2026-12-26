"use strict";

const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");

// Central configuration. All values overridable by environment (backend/.env).
// The gateway holds NO legal logic and NO legal constants — only transport
// and validation settings.
const BACKEND_ENV_PATH = path.resolve(__dirname, "../.env");

function readBackendDotenv() {
  if (!fs.existsSync(BACKEND_ENV_PATH)) return {};
  try {
    const parsed = dotenv.parse(fs.readFileSync(BACKEND_ENV_PATH, "utf8"));
    const cleaned = {};
    for (const [k, raw] of Object.entries(parsed)) {
      if (typeof raw === "string" && raw.trim()) {
        cleaned[k] = raw.trim();
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

if (process.env.LLM_SKIP_DOTENV_RELOAD !== "1") {
  dotenv.config({ path: BACKEND_ENV_PATH });
}

module.exports = {
  port: parseInt(process.env.PORT || "5000", 10),
  mlServiceUrl: process.env.ML_SERVICE_URL || "http://127.0.0.1:8000",
  mlTimeoutMs: parseInt(process.env.ML_TIMEOUT_MS || "15000", 10),

  // CORS allowlist — includes production custom domain + local dev frontends.
  corsOrigins: (
    process.env.CORS_ORIGINS ||
    "https://legallens.shreeharsha.online,https://www.legallens.shreeharsha.online,http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173"
  )
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),

  // Input validation bounds — must match the ML service contract
  // (ml-service/app/schemas.py SCENARIO_MIN/MAX_LENGTH).
  scenarioMinLength: 20,
  scenarioMaxLength: 2000,

  // Rate limiting (CLAUDE.md Section 4.4): 10 requests / minute / IP.
  rateLimitWindowMs: 60 * 1000,
  rateLimitMax: parseInt(process.env.RATE_LIMIT_MAX || "10", 10),

  // External LLM comparison settings
  llmTimeoutMs: parseInt(process.env.LLM_TIMEOUT_MS || "25000", 10),
  compareRateLimitMax: parseInt(process.env.COMPARE_RATE_LIMIT_MAX || "20", 10),
  readBackendDotenv,
};
