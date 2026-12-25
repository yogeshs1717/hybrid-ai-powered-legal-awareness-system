"""Smoke & Integration Tests for LegalLens FastAPI ML Service (Motor Vehicles Act, 1988).

Hits the real FastAPI routes (/health, /analyze) via TestClient against the
loaded classifier, prototype similarity issue detector, and knowledge base.

Run standalone:
    cd ml-service && ./venv/bin/pytest tests/test_mva_smoke.py -v -s
"""

from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path

import pytest

pytest.importorskip("fastapi")
from fastapi.testclient import TestClient  # noqa: E402

_ML_ROOT = Path(__file__).resolve().parents[1]
_REPO_ROOT = _ML_ROOT.parent
sys.path.insert(0, str(_ML_ROOT))

from app.main import app  # noqa: E402

CASES_FILE = _REPO_ROOT / "tests" / "nlp_cases.json"
CASES_DATA = json.loads(CASES_FILE.read_text(encoding="utf-8"))
CORE_MVA_CASES = CASES_DATA["core_mva_cases"]
EDGE_CASES = CASES_DATA["edge_cases"]

DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")
KANNADA_RE = re.compile(r"[\u0C80-\u0CFF]")

_RESULTS: list[dict] = []


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture(scope="module", autouse=True)
def print_summary_table():
    _RESULTS.clear()
    yield
    if _RESULTS:
        print("\n\n=== ML Service NLP Smoke Summary (Direct FastAPI) ===")
        print(f"{'ID':<28} {'Lang':<5} {'Status':<8} {'Latency(ms)':<12} {'Domain':<21} {'Sections'}")
        print("-" * 105)
        for row in _RESULTS:
            print(
                f"{row['id']:<28} {row['lang']:<5} {row['status']:<8} "
                f"{row['latency_ms']:<12.1f} {row['domain']:<21} {', '.join(row['sections'])}"
            )


# ---------------------------------------------------------------------------
# 1. Health & Availability + Security Leakage Checks
# ---------------------------------------------------------------------------
def test_health_and_availability(client):
    resp = client.get("/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["kb_acts"] > 0
    assert body["kb_issues"] > 0


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"scenario": None},
        {"scenario": 12345},
        {"scenario": ""},
        {"scenario": "   "},
        {"scenario": "short challan"},
        {"scenario": "a" * 2005},
    ],
)
def test_invalid_payloads_return_400_without_leaks(client, payload):
    resp = client.post("/analyze", json=payload)
    assert resp.status_code == 400
    raw = resp.text
    assert "Traceback" not in raw
    assert "api_key" not in raw.lower()
    assert "sk-" not in raw


def test_malformed_json_returns_400(client):
    resp = client.post(
        "/analyze",
        content=b"{not-valid-json",
        headers={"Content-Type": "application/json; charset=utf-8"},
    )
    assert resp.status_code == 400
    assert "Traceback" not in resp.text


# ---------------------------------------------------------------------------
# 2. Multilingual MVA Scenarios (en / hi / kn)
# ---------------------------------------------------------------------------
@pytest.mark.parametrize("case", CORE_MVA_CASES, ids=lambda c: c["id"])
def test_mva_multilingual_scenarios(client, case):
    if case.get("ml_direct_xfail"):
        pytest.xfail(
            "Direct raw-ML Hindi query without gateway translation lacks canonical tokens "
            "for this scenario; verified end-to-end via Node Gateway in mva_integration.test.js."
        )

    t0 = time.perf_counter()
    resp = client.post(
        "/analyze",
        json={"scenario": case["scenario"]},
        headers={"Content-Type": "application/json; charset=utf-8"},
    )
    latency_ms = (time.perf_counter() - t0) * 1000.0

    assert resp.status_code == 200
    assert latency_ms < 2000.0, f"ML inference too slow: {latency_ms:.1f}ms"

    data = resp.json()
    assert data["success"] is True
    assert data["is_valid_scenario"] is True
    assert data["disclaimer"]

    lang = case["language"]
    assert data["detected_language"] == lang

    domain_id = data["analysis"]["domain"]["id"]
    sections = [p["section"] for p in data.get("legal_provisions", [])]

    _RESULTS.append(
        {
            "id": case["id"],
            "lang": lang,
            "status": "PASS",
            "latency_ms": latency_ms,
            "domain": domain_id,
            "sections": sections,
        }
    )

    assert domain_id == case["expected_domain"]
    assert data["legal_information_status"] == "provisions_available"
    assert len(sections) > 0

    joined_sections = " ".join(sections)
    assert any(sec in joined_sections for sec in case["expected_sections"]), (
        f"Expected one of {case['expected_sections']} in {sections}"
    )


# ---------------------------------------------------------------------------
# 3. Edge Cases (Empty, Whitespace, Gibberish, Hinglish, Kanglish, Long)
# ---------------------------------------------------------------------------
def test_edge_case_gibberish_triggers_safe_fallback(client):
    resp = client.post("/analyze", json={"scenario": EDGE_CASES["gibberish"]})
    assert resp.status_code == 200
    data = resp.json()
    assert data["is_valid_scenario"] is False
    assert data["legal_information_status"] == "unknown_scenario"
    assert data["legal_provisions"] == []
    assert data["fallback_message"]


def test_edge_case_hinglish_and_kanglish_accepted(client):
    for key, expected_prefix in (("hinglish", "hi"), ("kanglish", "kn")):
        resp = client.post("/analyze", json={"scenario": EDGE_CASES[key]})
        assert resp.status_code == 200
        data = resp.json()
        assert data["success"] is True
        assert data["detected_language"].startswith(expected_prefix)
        assert data["analysis"]["domain"]["id"] == "traffic_enforcement"


def test_edge_case_max_length_boundary(client):
    # Just within 2000 chars should succeed cleanly with HTTP 200
    base = "Traffic police fined me without a breathalyzer test under Section 185. "
    long_valid = (base * 25)[:1950]
    resp = client.post("/analyze", json={"scenario": long_valid})
    assert resp.status_code == 200
    assert resp.json()["success"] is True
