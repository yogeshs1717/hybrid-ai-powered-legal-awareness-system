#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ML_PORT="${TEST_ML_PORT:-18000}"
GW_PORT="${TEST_GW_PORT:-15000}"
FE_PORT="${TEST_FE_PORT:-13000}"

MODE="all"
if [[ "${1:-}" == "--nlp-only" ]]; then
  MODE="nlp"
elif [[ "${1:-}" == "--e2e-only" ]]; then
  MODE="e2e"
fi

PIDS=()
cleanup() {
  for pid in "${PIDS[@]:-}"; do
    if kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
    fi
  done
}
trap cleanup EXIT INT TERM

wait_for_url() {
  local url="$1"
  local label="$2"
  local attempts="${3:-40}"
  for ((i = 1; i <= attempts; i++)); do
    if node -e "fetch('$url').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))" 2>/dev/null; then
      return 0
    fi
    sleep 0.5
  done
  echo "ERROR: $label did not become ready at $url" >&2
  return 1
}

find_ml_python() {
  if [[ -x "$ROOT_DIR/ml-service/venv/bin/python" ]]; then
    echo "$ROOT_DIR/ml-service/venv/bin/python"
  elif [[ -x "$ROOT_DIR/ml-service/.venv/bin/python" ]]; then
    echo "$ROOT_DIR/ml-service/.venv/bin/python"
  else
    command -v python3
  fi
}

ML_PYTHON="$(find_ml_python)"
ML_STATUS="SKIPPED"
GW_STATUS="SKIPPED"
E2E_STATUS="SKIPPED"

echo "============================================================"
echo "  LegalLens Automated Verification Suite (mode: $MODE)"
echo "============================================================"

if [[ "$MODE" == "all" || "$MODE" == "nlp" ]]; then
  echo ""
  echo "[1/3] Running FastAPI ML Service Smoke Tests (pytest)..."
  if (cd "$ROOT_DIR/ml-service" && "$ML_PYTHON" -m pytest tests/test_mva_smoke.py -v -s); then
    ML_STATUS="PASS"
  else
    ML_STATUS="FAIL"
    exit 1
  fi
fi

echo ""
echo "[Boot] Starting temporary ML Service on 127.0.0.1:$ML_PORT..."
(
  cd "$ROOT_DIR/ml-service"
  exec "$ML_PYTHON" -m uvicorn app.main:app --host 127.0.0.1 --port "$ML_PORT" --log-level warning
) &
PIDS+=($!)
wait_for_url "http://127.0.0.1:$ML_PORT/health" "ML Service"

if [[ "$MODE" == "all" || "$MODE" == "nlp" ]]; then
  echo ""
  echo "[2/3] Running Express Gateway Unit + Live NLP Integration Tests..."
  if (
    cd "$ROOT_DIR/backend"
    node --test tests/gateway.test.js && \
    REQUIRE_LIVE_ML=1 \
    ML_SERVICE_URL="http://127.0.0.1:$ML_PORT" \
    RATE_LIMIT_MAX=100 \
    node --test tests/mva_integration.test.js
  ); then
    GW_STATUS="PASS"
  else
    GW_STATUS="FAIL"
    exit 1
  fi
fi

if [[ "$MODE" == "all" || "$MODE" == "e2e" ]]; then
  echo ""
  echo "[Boot] Starting Gateway (:$GW_PORT) and Frontend (:$FE_PORT) for Playwright..."
  (
    cd "$ROOT_DIR/backend"
    PORT="$GW_PORT" \
    ML_SERVICE_URL="http://127.0.0.1:$ML_PORT" \
    exec node src/server.js >/tmp/legallens_e2e_gw.log 2>&1
  ) &
  PIDS+=($!)
  wait_for_url "http://127.0.0.1:$GW_PORT/api/health" "API Gateway"

  (
    cd "$ROOT_DIR/frontend"
    VITE_GATEWAY_URL="http://127.0.0.1:$GW_PORT" \
    exec npx vite --host 127.0.0.1 --port "$FE_PORT" --strictPort >/tmp/legallens_e2e_fe.log 2>&1
  ) &
  PIDS+=($!)
  wait_for_url "http://127.0.0.1:$FE_PORT/" "Frontend Vite Server"

  echo "[3/3] Running Playwright End-to-End Browser Tests (headless)..."
  if (
    cd "$ROOT_DIR/frontend"
    E2E_BASE_URL="http://127.0.0.1:$FE_PORT" npx playwright test
  ); then
    E2E_STATUS="PASS"
  else
    E2E_STATUS="FAIL"
    exit 1
  fi
fi

echo ""
echo "============================================================"
echo "  Final Test Summary"
echo "============================================================"
echo "  ML Service (pytest)         : $ML_STATUS"
echo "  Backend + NLP Integration   : $GW_STATUS"
echo "  Playwright E2E (headless)   : $E2E_STATUS"
echo "============================================================"
