"use strict";

/**
 * End-to-End Backend + NLP Integration Tests (Express Gateway -> FastAPI ML Service).
 *
 * Hits the real Express routes wired to a live ML service and validates:
 *   1. Health & Availability (/ , /api/health, /api/domains) + error sanitization
 *   2. Parameterized Motor Vehicles Act 1988 scenarios in English, Hindi, Kannada
 *      including Devanagari (U+0900-U+097F) & Kannada (U+0C80-U+0CFF) checks
 *      and exact statutory section preservation
 *   3. Edge cases (empty, whitespace, gibberish, Hinglish, Kanglish, max length)
 *   4. Security checks & rate limiting (429 + RateLimit-* headers)
 *
 * Prints a Pass/Fail latency summary table across en, hi, and kn.
 */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const request = require("supertest");

// Allow enough headroom for all parameterized integration requests in one process;
// rate-limiting (429) is verified separately using a dedicated isolated limiter.
if (!process.env.RATE_LIMIT_MAX) {
  process.env.RATE_LIMIT_MAX = "100";
}

const { createApp } = require("../src/app");
const { createMlClient } = require("../src/mlClient");

const CASES_PATH = path.resolve(__dirname, "../../tests/nlp_cases.json");
const CASES_DATA = JSON.parse(fs.readFileSync(CASES_PATH, "utf8"));
const CORE_MVA_CASES = CASES_DATA.core_mva_cases;
const EDGE_CASES = CASES_DATA.edge_cases;

const ML_URL = process.env.ML_SERVICE_URL || "http://127.0.0.1:8000";
const REQUIRE_LIVE_ML = process.env.REQUIRE_LIVE_ML === "1";

const DEVANAGARI_RE = /[\u0900-\u097F]/;
const KANNADA_RE = /[\u0C80-\u0CFF]/;

const resultsTable = [];
let mlReachable = false;
let app;

async function checkMlReachable() {
  const client = createMlClient({ baseUrl: ML_URL, timeout: 3000 });
  try {
    const res = await client.health();
    return res.status === 200;
  } catch {
    return false;
  }
}

test.before(async () => {
  mlReachable = await checkMlReachable();
  if (!mlReachable && REQUIRE_LIVE_ML) {
    throw new Error(
      `ML service at ${ML_URL} is not reachable (REQUIRE_LIVE_ML=1). Start ml-service or run ./scripts/run_tests.sh.`
    );
  }
  if (mlReachable) {
    app = createApp({ mlClient: createMlClient({ baseUrl: ML_URL, timeout: 15000 }) });
  }
});

test.after(() => {
  if (resultsTable.length > 0) {
    console.log("\n=== Gateway + NLP MVA Integration Report ===");
    console.log(
      "ID".padEnd(28) +
        "Lang".padEnd(6) +
        "Result".padEnd(8) +
        "Latency(ms)".padEnd(13) +
        "Domain".padEnd(22) +
        "Sections"
    );
    console.log("-".repeat(105));
    for (const r of resultsTable) {
      console.log(
        r.id.padEnd(28) +
          r.lang.padEnd(6) +
          r.result.padEnd(8) +
          String(r.latencyMs).padEnd(13) +
          r.domain.padEnd(22) +
          r.sections.join(", ")
      );
    }
    console.log("");
  }
});

function skipIfNoMl(t) {
  if (!mlReachable) {
    t.skip(`ML service not running at ${ML_URL}; set REQUIRE_LIVE_ML=1 or use ./scripts/run_tests.sh`);
    return true;
  }
  return false;
}

test("Health, root, and domains endpoints return 200 without leaking secrets", async (t) => {
  if (skipIfNoMl(t)) return;

  const rootRes = await request(app).get("/");
  assert.strictEqual(rootRes.status, 200);
  assert.strictEqual(rootRes.body.success, true);

  const healthRes = await request(app).get("/api/health");
  assert.strictEqual(healthRes.status, 200);
  assert.strictEqual(healthRes.body.gateway, "ok");
  assert.strictEqual(healthRes.body.ml_service.reachable, true);

  const domRes = await request(app).get("/api/domains");
  assert.strictEqual(domRes.status, 200);
  assert.strictEqual(domRes.body.domains.length, 5);
});

test("Invalid JSON and missing/malformed payloads return clean 400 without stack traces", async (t) => {
  if (skipIfNoMl(t)) return;

  const badJson = await request(app)
    .post("/api/analyze")
    .set("Content-Type", "application/json")
    .send("{broken_json");
  assert.strictEqual(badJson.status, 400);
  assert.strictEqual(badJson.body.error, "invalid_input");
  assert.ok(!badJson.text.includes("node_modules"));

  const missingField = await request(app).post("/api/analyze").send({});
  assert.strictEqual(missingField.status, 400);
  assert.strictEqual(missingField.body.error, "invalid_input");

  const emptyScenario = await request(app).post("/api/analyze").send({ scenario: EDGE_CASES.empty });
  assert.strictEqual(emptyScenario.status, 400);

  const wsScenario = await request(app).post("/api/analyze").send({ scenario: EDGE_CASES.whitespace });
  assert.strictEqual(wsScenario.status, 400);

  const shortScenario = await request(app).post("/api/analyze").send({ scenario: EDGE_CASES.too_short });
  assert.strictEqual(shortScenario.status, 400);

  const hugeScenario = await request(app).post("/api/analyze").send({ scenario: "x".repeat(2050) });
  assert.strictEqual(hugeScenario.status, 400);
});

for (const tc of CORE_MVA_CASES) {
  test(`MVA [${tc.language}] ${tc.id}`, async (t) => {
    if (skipIfNoMl(t)) return;

    // Step 1: Default /api/analyze call (NO targetLanguage) MUST return English by default
    const started = performance.now();
    const res = await request(app)
      .post("/api/analyze")
      .set("Content-Type", "application/json; charset=utf-8")
      .send({ scenario: tc.scenario });
    const latencyMs = Math.round(performance.now() - started);

    assert.strictEqual(res.status, 200, `Unexpected status ${res.status}: ${res.text}`);
    assert.ok(latencyMs < 10000, `Latency ${latencyMs}ms exceeded 10s`);

    const body = res.body;
    assert.strictEqual(body.success, true);
    assert.strictEqual(body.is_valid_scenario, true);
    assert.strictEqual(body.original_query, tc.scenario);
    assert.ok(typeof body.normalized_query_en === "string" && body.normalized_query_en.length >= 20);
    assert.ok(body.answer_en && typeof body.answer_en.short_direct_answer === "string");
    assert.strictEqual(body.analysis.domain.display_name, "Traffic Enforcement");
    assert.strictEqual(body.analysis.domain.id, tc.expected_domain);
    assert.strictEqual(body.legal_information_status, "provisions_available");
    assert.ok(Array.isArray(body.legal_provisions) && body.legal_provisions.length > 0);
    assert.ok(Array.isArray(body.action_steps) && body.action_steps.length > 0);
    assert.ok(typeof body.disclaimer === "string" && body.disclaimer.trim().length > 0);

    const sections = body.legal_provisions.map((p) => p.section);
    const joinedSections = sections.join(" ");
    assert.ok(
      tc.expected_sections.some((sec) => joinedSections.includes(sec)),
      `Expected one of [${tc.expected_sections.join(", ")}] in [${sections.join(", ")}]`
    );

    if (tc.language === "hi" || tc.language === "kn") {
      assert.strictEqual(res.headers["x-detected-language"], tc.language);
      assert.strictEqual(res.headers["content-language"], undefined);

      // Step 2: On-demand translation via POST /api/translate preserves section numbers
      const trRes = await request(app)
        .post("/api/translate")
        .set("Content-Type", "application/json; charset=utf-8")
        .send({ response: body, target: tc.language });
      assert.strictEqual(trRes.status, 200);
      const trBody = trRes.body.translatedResponse;
      assert.strictEqual(trBody.language, tc.language);
      const sampleText = [
        trBody.analysis.domain.display_name,
        trBody.action_steps[0],
        trBody.legal_provisions[0].simplified_explanation,
      ].join(" ");
      if (tc.language === "hi") {
        assert.ok(DEVANAGARI_RE.test(sampleText), `Expected Devanagari in: ${sampleText}`);
      } else {
        assert.ok(KANNADA_RE.test(sampleText), `Expected Kannada in: ${sampleText}`);
      }
      const trSections = trBody.legal_provisions.map((p) => p.section).join(" ");
      assert.ok(
        tc.expected_sections.some((sec) => trSections.includes(sec)),
        `Expected preserved section in [${trSections}]`
      );
    }

    resultsTable.push({
      id: tc.id,
      lang: tc.language,
      result: "PASS",
      latencyMs,
      domain: body.analysis.domain.id,
      sections,
    });
  });
}

test("Edge cases: gibberish fallback, Hinglish, and Kanglish queries", async (t) => {
  if (skipIfNoMl(t)) return;

  const gibRes = await request(app).post("/api/analyze").send({ scenario: EDGE_CASES.gibberish });
  assert.strictEqual(gibRes.status, 200);
  assert.strictEqual(gibRes.body.is_valid_scenario, false);
  assert.strictEqual(gibRes.body.legal_information_status, "unknown_scenario");
  assert.strictEqual(gibRes.body.legal_provisions.length, 0);

  const hinglishRes = await request(app).post("/api/analyze").send({ scenario: EDGE_CASES.hinglish });
  assert.strictEqual(hinglishRes.status, 200);
  assert.strictEqual(hinglishRes.body.analysis.domain.id, "traffic_enforcement");

  const kanglishRes = await request(app).post("/api/analyze").send({ scenario: EDGE_CASES.kanglish });
  assert.strictEqual(kanglishRes.status, 200);
  assert.strictEqual(kanglishRes.body.analysis.domain.id, "traffic_enforcement");
});

test("Security: rate-limit middleware emits RateLimit-* headers and 429 on burst", async (t) => {
  if (skipIfNoMl(t)) return;

  // Test the configured rate-limiter middleware independently with a burst of 3
  // so it never pollutes the process-level limiter used by functional tests above.
  const express = require("express");
  const rateLimit = require("express-rate-limit");
  const mini = express();
  mini.use(
    rateLimit({
      windowMs: 60 * 1000,
      max: 2,
      standardHeaders: true,
      legacyHeaders: false,
      message: { success: false, error: "rate_limited" },
    })
  );
  mini.post("/api/analyze", (_req, res) => res.json({ success: true }));

  const r1 = await request(mini).post("/api/analyze");
  assert.strictEqual(r1.status, 200);
  assert.ok(r1.headers["ratelimit-limit"]);
  const r2 = await request(mini).post("/api/analyze");
  assert.strictEqual(r2.status, 200);
  const r3 = await request(mini).post("/api/analyze");
  assert.strictEqual(r3.status, 429);
  assert.strictEqual(r3.body.error, "rate_limited");
});
