# LegalLens Automated Testing Guide

This suite verifies the **FastAPI ML Service**, **Node.js/Express API Gateway**, **Multilingual NLP Pipeline** (`en`, `hi`, `kn`), and **React Frontend** in a single command without conflicting with any already-running dev servers (uses isolated test ports `18000`, `15000`, and `13000`).

---

## 1. Run Everything With One Command

From the repository root:

```bash
npm run test:all
# or directly:
./scripts/run_tests.sh
```

What this executes in sequence:
1. **ML Service Smoke Tests** (`ml-service/tests/test_mva_smoke.py` via `pytest`) — validates `/health`, input validation (`400`), edge cases, and direct ML scenarios.
2. **Backend + Live NLP Integration Tests** (`backend/tests/gateway.test.js` and `backend/tests/mva_integration.test.js` via `node --test` + `supertest`) — boots a temporary ML service, tests all Express routes, verifies `en` / `hi` (Devanagari `U+0900–U+097F`) / `kn` (Kannada `U+0C80–U+0CFF`) responses, exact Motor Vehicles Act section numbers (`185`, `139_cmvr`/`130`, `127`), edge cases, rate limiting (`429`), and prints a **Pass/Fail + Latency Table**.
3. **Playwright E2E Browser Tests** (`frontend/e2e/legallens.spec.ts`) — boots isolated Gateway + Vite servers and runs headless Chromium across desktop (`1280×800`) and mobile (`390×844`) viewports, submitting English, Hindi, and Kannada queries plus empty/invalid inputs (`trace: "on-first-retry"`).

---

## 2. Run Only NLP + Backend Checks (Fast Iteration)

When tweaking prompts, canonical dictionaries, or classification models, skip the browser tests:

```bash
npm run test:nlp
# or:
./scripts/run_tests.sh --nlp-only
```

To run only the Python ML service tests directly:

```bash
cd ml-service && ./venv/bin/pytest tests/test_mva_smoke.py -v -s
```

To run only the Playwright browser tests:

```bash
npm run test:e2e
```

---

## 3. Add a New Hindi / Kannada / English Test Case in 10 Seconds

All parameterized NLP and E2E test cases live in **[tests/nlp_cases.json](tests/nlp_cases.json)**.

Add a new object to `"core_mva_cases"`:

```json
{
  "id": "mva_helmet_hi",
  "language": "hi",
  "scenario": "ट्रैफिक पुलिस ने बिना हेलमेट के 1000 रुपये का चालान काट दिया जबकि मैंने आईएसआई हेलमेट पहना था।",
  "expected_domain": "traffic_enforcement",
  "expected_issue": "seatbelt_helmet_camera_dispute",
  "expected_sections": ["129", "194D"],
  "expect_indic_script": true
}
```

Re-run `npm run test:nlp` — both `pytest` and the Node Gateway integration suite automatically pick up the new case and report its latency and Pass/Fail status.
