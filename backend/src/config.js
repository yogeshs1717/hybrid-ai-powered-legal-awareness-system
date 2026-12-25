"use strict";

// Central configuration. All values overridable by environment (.env).
// The gateway holds NO legal logic and NO legal constants — only transport
// and validation settings.

require("dotenv").config();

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
};
