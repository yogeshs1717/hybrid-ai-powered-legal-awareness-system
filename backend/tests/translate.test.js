"use strict";

const test = require("node:test");
const assert = require("node:assert");
const request = require("supertest");
const { createApp } = require("../src/app");
const { detectScript, translateText, translateAnalyzeResponse } = require("../src/translator");

test("detectScript accurately identifies Hindi, Kannada, and English scripts", () => {
  assert.strictEqual(detectScript("Hello world, this is a test."), "en");
  assert.strictEqual(detectScript("नमस्ते, यह एक परीक्षण है।"), "hi");
  assert.strictEqual(detectScript("ನಮಸ್ಕಾರ, ಇದು ಒಂದು ಪರೀಕ್ಷೆ."), "kn");
});

test("POST /api/translate validates input and returns 400 if text is missing", async () => {
  const app = createApp();
  const res = await request(app).post("/api/translate").send({});
  assert.strictEqual(res.status, 400);
  assert.strictEqual(res.body.success, false);
});

test("POST /api/translate translates text to Hindi and Kannada", async () => {
  const app = createApp();
  const resHi = await request(app)
    .post("/api/translate")
    .send({ text: "Consumer Protection", target: "hi" });
  assert.strictEqual(resHi.status, 200);
  assert.strictEqual(resHi.body.success, true);
  assert.ok(typeof resHi.body.translated === "string");
  assert.ok(resHi.body.translated.length > 0);

  const resKn = await request(app)
    .post("/api/translate")
    .send({ text: "Consumer Protection", target: "kn" });
  assert.strictEqual(resKn.status, 200);
  assert.strictEqual(resKn.body.success, true);
  assert.ok(typeof resKn.body.translated === "string");
  assert.ok(resKn.body.translated.length > 0);
});

test("POST /api/translate translates an array of texts", async () => {
  const app = createApp();
  const res = await request(app)
    .post("/api/translate")
    .send({ texts: ["Cyber Fraud", "Action Steps"], target: "hi" });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.success, true);
  assert.ok(Array.isArray(res.body.translated));
  assert.strictEqual(res.body.translated.length, 2);
});

test("translateAnalyzeResponse translates structured analysis result into Hindi and Kannada", async () => {
  const sample = {
    analysis: {
      domain: { id: "cyber_fraud", display_name: "Cyber Fraud" },
      issue: { id: "otp_fraud", display_name: "OTP Fraud", issue_match_reason: "Matched prototype" },
    },
    action_steps: ["Immediately inform your bank.", "File a police complaint."],
    legal_provisions: [
      { title: "Identity theft", simplified_explanation: "Fraudulent use of credentials.", provision_relevance_rationale: "OTP was stolen." },
    ],
    portals: [{ name: "Cyber Crime Portal", purpose: "Reporting fraud" }],
    disclaimer: "For legal awareness only.",
  };

  const hiRes = await translateAnalyzeResponse(sample, "hi");
  assert.strictEqual(hiRes.language, "hi");
  assert.strictEqual(hiRes.analysis.domain.id, "cyber_fraud"); // ID preserved
  assert.ok(/[\u0900-\u097F]/.test(hiRes.analysis.domain.display_name));
  assert.ok(/[\u0900-\u097F]/.test(hiRes.action_steps[0]));

  const knRes = await translateAnalyzeResponse(sample, "kn");
  assert.strictEqual(knRes.language, "kn");
  assert.strictEqual(knRes.analysis.domain.id, "cyber_fraud"); // ID preserved
  assert.ok(/[\u0C80-\u0CFF]/.test(knRes.analysis.domain.display_name));
  assert.ok(/[\u0C80-\u0CFF]/.test(knRes.action_steps[0]));
});

test("translateText preserves statutory section numbers and official names verbatim", async () => {
  const sample =
    "Under Section 185 and Section 127(3) of the Motor Vehicles Act, 1988, DigiLocker and mParivahan rules issued by MoRTH apply.";

  const hiText = await translateText(sample, "hi", "en");
  assert.ok(/[\u0900-\u097F]/.test(hiText));
  assert.ok(hiText.includes("Section 185"), `Expected Section 185 in: ${hiText}`);
  assert.ok(hiText.includes("Section 127(3)"), `Expected Section 127(3) in: ${hiText}`);
  assert.ok(hiText.includes("Motor Vehicles Act, 1988"), `Expected Motor Vehicles Act, 1988 in: ${hiText}`);
  assert.ok(hiText.includes("DigiLocker"), `Expected DigiLocker in: ${hiText}`);
  assert.ok(hiText.includes("mParivahan"), `Expected mParivahan in: ${hiText}`);
  assert.ok(hiText.includes("MoRTH"), `Expected MoRTH in: ${hiText}`);

  const knText = await translateText(sample, "kn", "en");
  assert.ok(/[\u0C80-\u0CFF]/.test(knText));
  assert.ok(knText.includes("Section 185"), `Expected Section 185 in: ${knText}`);
  assert.ok(knText.includes("Section 127(3)"), `Expected Section 127(3) in: ${knText}`);
  assert.ok(knText.includes("DigiLocker"), `Expected DigiLocker in: ${knText}`);
  assert.ok(knText.includes("mParivahan"), `Expected mParivahan in: ${knText}`);
  assert.ok(knText.includes("MoRTH"), `Expected MoRTH in: ${knText}`);
});

test("POST /api/translate supports batched arrays exceeding 16kb total JSON", async () => {
  const app = createApp();
  const longTexts = Array.from({ length: 20 }, (_, i) => `Sample legal awareness item ${i}: ` + "x".repeat(900));
  const res = await request(app)
    .post("/api/translate")
    .send({ texts: longTexts, target: "en", source: "en" });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.success, true);
  assert.strictEqual(res.body.translated.length, 20);
});
