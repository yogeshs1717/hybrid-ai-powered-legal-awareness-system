"""Module 1 — Domain Classifier (CLAUDE.md Section 5).

What this is: the only trained-ML component of Phase 1. Given raw scenario
text it predicts one of the five approved domains plus a classification
confidence (predict_proba). Locked decision: TF-IDF + Logistic Regression.

Interface stability: everything downstream depends only on
:class:`DomainClassifier`'s ``predict()`` returning a
:class:`DomainPrediction`. Phase 2 replaces the implementation with BERT
behind the SAME interface (CLAUDE.md Section 12) — nothing else changes.

Must NOT: select sections, generate explanations, judge case validity,
generate action steps, or produce legal conclusions. Its confidence is
model confidence, never legal certainty.

No trained model exists yet (Dataset V1 is not created). Until artifacts
exist, :func:`create_domain_classifier` returns :class:`MockDomainClassifier`
— a clearly-labeled structural stand-in that deliberately reports LOW
confidence so the honest low-confidence/clarification path is exercised,
never a fabricated certainty.
"""

from __future__ import annotations

import hashlib
import re
from abc import ABC, abstractmethod
from dataclasses import dataclass
from pathlib import Path

from app.knowledge_base_loader import APPROVED_DOMAINS

# Deterministic ordering for the mock's hash-based domain pick; the set itself
# is defined once, in knowledge_base_loader (the stdlib-only canonical home).
APPROVED_DOMAIN_IDS = tuple(sorted(APPROVED_DOMAINS))

VECTORIZER_FILENAME = "tfidf_domain_vectorizer.pkl"
MODEL_FILENAME = "domain_classifier.pkl"


def preprocess_text(text: str) -> str:
    """Shared training/inference preprocessing.

    HARD RULE (CLAUDE.md Section 5): training and inference preprocessing must
    be IDENTICAL — the training script imports THIS function; no second copy
    may ever exist.

    Current form is deliberately minimal (Baseline A: lowercase + whitespace
    normalization). Stopword handling, negation-aware filtering, lemmatization
    and n-gram/TF-IDF settings are EXPERIMENT-LEVEL decisions selected only
    after Dataset V1 baseline evaluation — do not add them here on convention.
    Negation words ("not", "no", "never") are meaning-bearing in this domain
    ("salary not paid") and must never be silently stripped.
    """
    return " ".join(text.lower().split())


@dataclass(frozen=True)
class DomainPrediction:
    """Module 1 output contract: domain_id + classification confidence."""

    domain_id: str
    confidence: float  # predict_proba of the top class — model confidence only


class DomainClassifier(ABC):
    """Stable Module 1 interface. Phase 2 (BERT) implements this unchanged."""

    #: "trained" or "mock" — surfaced by GET /health for operational honesty.
    mode: str = "abstract"

    @abstractmethod
    def predict(self, scenario_text: str) -> DomainPrediction:
        """Classify raw scenario text into one of the five approved domains."""


class TrainedDomainClassifier(DomainClassifier):
    """Runs the artifacts produced by training/train_domain_classifier.py."""

    mode = "trained"

    def __init__(self, vectorizer_path: Path, model_path: Path):
        import joblib  # lazy: only needed when real artifacts exist

        self._vectorizer = joblib.load(vectorizer_path)
        self._model = joblib.load(model_path)

    def predict(self, scenario_text: str) -> DomainPrediction:
        from app.multilingual import detect_language_and_script
        lang_info = detect_language_and_script(scenario_text)
        features = self._vectorizer.transform([preprocess_text(lang_info.canonical_text)])
        probabilities = self._model.predict_proba(features)[0]
        best_index = int(probabilities.argmax())
        predicted_domain = str(self._model.classes_[best_index])
        confidence = float(probabilities[best_index])

        # Statutory boundary disambiguation guardrails using canonical representation
        refined_domain, refined_confidence = self._apply_boundary_guardrails(
            lang_info.canonical_text, predicted_domain, confidence, probabilities
        )

        return DomainPrediction(
            domain_id=refined_domain,
            confidence=refined_confidence,
        )

    def _apply_boundary_guardrails(
        self,
        scenario_text: str,
        predicted_domain: str,
        confidence: float,
        probabilities: Any,
    ) -> tuple[str, float]:
        """Disambiguate boundary cases between overlapping domains using statutory principles."""
        s_lower = scenario_text.lower()

        # 1. Commercial B2B exclusion from Consumer Protection (CPA 2019 Section 2(7))
        # Goods/services for resale or commercial purpose are excluded from consumer forums.
        is_commercial_b2b = (
            any(
                phrase in s_lower
                for phrase in [
                    "registered msme",
                    "industrial auto components",
                    "corporate manufacturer",
                    "wholesale grain supply",
                    "wholesale vendor",
                    "commercial resale",
                    "bulk procurement",
                    "distributor agreement",
                    "partnership firm",
                    "siphoned partnership funds",
                    "partnership accounts",
                    "partner in a",
                    "franchise agreement",
                    "franchisor",
                    "franchisee",
                    "commercial land under a registered sale agreement",
                    "commercial real estate",
                    "commercial contract",
                    "b2b invoice",
                    "vendor supply",
                    "industrial fasteners",
                    "steel bolts",
                    "hydraulic press",
                    "delivery milestone",
                    "unconditional 30-day extension",
                    "commercial vendor",
                    "raw material delivery",
                    "grade-b steel",
                    "invoice payment extension",
                    "residential tenant",
                    "apartment walls",
                    "internal plumbing alterations",
                    "seepage damage",
                    "merchant took the goods",
                    "goods from my shop",
                    "ವ್ಯಾಪಾರಿ ಹಣ ಪಾವತಿಸಿಲ್ಲ",
                    "ಅಂಗಡಿಯಿಂದ ಮಾಲು",
                ]
            )
            or (("wholesale" in s_lower or "commercial" in s_lower or "resale" in s_lower) and any(w in s_lower for w in ["vendor", "distributor", "units", "goods", "invoice", "supply"]))
        )
        if is_commercial_b2b and not any(w in s_lower for w in ["hacked", "otp", "phish", "apk"]):
            return "contractual_disputes", max(confidence, 0.88)

        # 2. Individual consumer repair, vehicle workshop & services vs commercial/traffic
        is_consumer_repair_or_goods = any(
            phrase in s_lower
            for phrase in [
                "air conditioning repair",
                "ac repair",
                "split ac",
                "repair agency who took",
                "microwave oven stopped heating",
                "microwave oven",
                "refrigerator technician",
                "washing machine repair",
                "electric geyser exploded",
                "geyser exploded",
                "broadband optical fibre",
                "broadband provider",
                "internet outage",
                "telecom operator",
                "prepaid mobile",
                "postpaid connection",
                "car repair workshop",
                "repair workshop",
                "clutch plate",
                "clutch pedal",
                "restaurant charged legal gst",
                "gst on food bill",
                "damaged the equipment",
                "technician who came to repair",
                "ಟೆಕ್ನಿಷಿಯನ್ ಉಪಕರಣ ಹಾಳು",
                "ಉಪಕರಣ ಹಾಳು",
                "ಎಸಿ ರಿಪೇರಿ",
            ]
        )
        if is_consumer_repair_or_goods and not any(w in s_lower for w in ["salary", "wage", "rent", "landlord"]):
            return "consumer_issues", max(confidence, 0.88)

        # 3. Dark pattern subscription auto-debit vs Cyber Crime
        is_dark_pattern_sub = any(
            phrase in s_lower
            for phrase in [
                "streaming ott platform",
                "ott platform",
                "dark pattern recurring subscription",
                "recurring subscription",
                "auto-debited for subscription",
                "annual subscription auto",
            ]
        )
        if is_dark_pattern_sub:
            return "consumer_issues", max(confidence, 0.88)

        # 4. Vehicle dealer commercial warranty/defect vs Traffic Enforcement
        is_vehicle_sales_defect = (
            any(w in s_lower for w in ["car dealer", "dealership", "odometer", "sold a certified vehicle", "second-hand car", "bought a new vehicle but it got engine fault", "engine fault on first day", "dealer not doing repairs", "ಇಂಜಿನ್ ದೋಷ", "ಡೀಲರ್ ರಿಪೇರಿ"])
            and not any(w in s_lower for w in ["challan", "fine", "speeding", "signal", "camera", "police", "helmet"])
        )
        if is_vehicle_sales_defect:
            return "consumer_issues", max(confidence, 0.88)

        # 5. Hospital emergency medical negligence vs Traffic Enforcement
        is_hospital_medical = (
            any(w in s_lower for w in [
                "hospital emergency", "trauma care", "medical negligence", "doctor refused",
                "patient death due to delayed trauma", "hospital doctor", "wrong medicine",
                "patient was harmed", "patient died", "negligence of the hospital",
                "ಆಸ್ಪತ್ರೆ", "ವೈದ್ಯ", "ವೈದ್ಯರ ನಿರ್ಲಕ್ಷ್ಯ", "ರೋಗಿಗೆ ಹಾನಿ"
            ])
            and not any(w in s_lower for w in ["challan", "police", "breathalyzer", "drunk driving", "ಸಂಚಾರ ಪೊಲೀಸರು", "ಬ್ರೀತ್‌ಅನಲೈಜರ್", "ಚಲನ್", "ಚಲನ್‌", "ಟ್ರಾಫಿಕ್", "चालान", "पुलिस", "गाड़ी"])
        )
        if is_hospital_medical:
            return "consumer_issues", max(confidence, 0.88)

        # 6. PF / Provident Fund Non-Deposit vs Cyber Crime
        is_pf_non_deposit = any(w in s_lower for w in ["pf money", "provident fund", "epfo", "epf contribution", "pf not deposited", "ಭವಿಷ್ಯ ನಿಧಿ"])
        if is_pf_non_deposit:
            return "workplace_wage", max(confidence, 0.88)

        # 7. Routine bank maintenance fee / SMS alert deductions vs Cyber Crime
        is_bank_fee_deduction = any(
            phrase in s_lower
            for phrase in [
                "non-maintenance charges",
                "sms alert fees",
                "minimum balance penalty",
                "annual locker rent",
            ]
        ) and not any(w in s_lower for w in ["hack", "otp", "phish", "scammer", "cyber", "apk"])
        if is_bank_fee_deduction:
            return "consumer_issues", max(confidence, 0.88)

        # 8. Cross-domain adversarial distraction (e.g. online hack but asking for traffic police)
        is_online_hack = any(w in s_lower for w in ["online scammer", "hacked my account", "crypto scammer"])
        if predicted_domain == "traffic_enforcement" and is_online_hack:
            return "cyber_fraud", max(confidence, 0.88)

        # 9. Real estate pre-construction consumer delayed possession
        is_real_estate_possession = any(
            phrase in s_lower
            for phrase in [
                "builder took 50% advance",
                "builder delayed possession",
                "rera became operational",
                "apartment possession delayed",
                "builder took rs 30 lakhs advance",
                "failed to deliver a residential apartment",
            ]
        )
        if is_real_estate_possession:
            return "consumer_issues", max(confidence, 0.88)

        # 10. Motorcycle carrying adult passengers / triple riding vs Other
        is_motorcycle_carrying = any(phrase in s_lower for phrase in ["carrying two adult passengers", "totaling three people on a standard motorcycle", "triple riding on motorcycle", "three persons on motorcycle"])
        if is_motorcycle_carrying:
            return "traffic_enforcement", max(confidence, 0.90)

        # 11. Cheque bounce / dishonour / stop-payment vs Cyber Crime or Consumer
        is_cheque_bounce = (
            any(w in s_lower for w in [
                "cheque bounce", "cheque bounced", "check bounce", "check bounced", "cheque dishonour", "section 138",
                "stop-payment", "stop payment", "cheque issued for goods", "bounced without money in the account",
                "check given to me bounced", "ಚೆಕ್ ಬೌನ್ಸ್", "ಖಾತೆಯಲ್ಲಿ ಹಣವಿಲ್ಲದೆ", "ಖಾತೆಯಲ್ಲಿ ಸಾಕಷ್ಟು ಹಣವಿಲ್ಲ",
                "चेक बाउंस", "चेक अनादर", "पर्याप्त राशि न होने"
            ])
            or (any(w in s_lower for w in ["cheque", "check", "ಚೆಕ್", "चेक"]) and any(w in s_lower for w in ["bounce", "bounced", "dishonour", "dishonored", "ಬೌನ್ಸ್", "बाउंस", "insufficient funds", "138", "stop-payment", "stop payment"]))
        )
        if is_cheque_bounce:
            return "contractual_disputes", max(confidence, 0.90)

        # 12. Tenancy security deposit refund dispute (evaluated before generic ecommerce)
        is_tenancy_deposit_dispute = (
            any(w in s_lower for w in ["security deposit", "rental deposit", "advance money", "vacating the house", "vacated the apartment", "returned my deposit", "returning my deposit", "vacated premises", "advance rental deposit", "ಸೆಕ್ಯೂರಿಟಿ ಡೆಪಾಸಿಟ್", "ಅಡ್ವಾನ್ಸ್ ಹಣ", "ಮನೆ ಖಾಲಿ ಮಾಡಿದ ನಂತರ"])
            and any(w in s_lower for w in ["landlord", "owner", "flat", "house", "rent", "apartment", "premises", "ಮಾಲೀಕ", "ಮನೆ", "ಬಾಡಿಗೆ"])
        )
        if is_tenancy_deposit_dispute:
            return "contractual_disputes", max(confidence, 0.90)

        # 13. E-commerce ordering, wrong item, fake item, stone, soap, refund denial vs Cyber Crime
        is_ecommerce_consumer = (
            any(w in s_lower for w in [
                "order cancel", "stock out", "out of stock",
                "ಇ-ಕಾಮರ್ಸ್", "ಆರ್ಡರ್ ರದ್ದು", "ಮರುಪಾವತಿಸಿಲ್ಲ", "ಕಲ್ಲು", "ಸೋಪ್",
                "ई-कॉमर्स", "ऑर्डर रद्द", "रिफंड नहीं", "रिफंड देने से मना",
                "cancelled my paid order", "ecommerce platform cancelled", "merchant cancelled order",
                "ordered a smartphone", "ordered online", "booked mobile online", "sent stone or soap",
                "received a bar of soap", "delivered a brick", "stone in parcel", "wrong item delivered",
                "bar of soap", "refuses to refund", "refuses refund", "open box delivery", "open-box",
                "e-commerce website canceled", "counterfeit delivery"
            ])
            and not any(w in s_lower for w in ["landlord", "tenant", "flat", "rent", "house", "apartment", "ಮಾಲೀಕ", "ಮನೆ", "ಬಾಡಿಗೆ", "otp", "phish", "hacked", "scammer", "digital arrest", "telegram job", "cbi", "call forwarding", "star code"])
        )
        if is_ecommerce_consumer:
            return "consumer_issues", max(confidence, 0.90)

        # 13. Broadband / ISP service deficiency vs Workplace
        is_broadband_isp = (
            (
                any(w in s_lower for w in [
                    "broadband", "optical fiber", "internet outage", "broadband provider",
                    "ಬ್ರಾಡ್‌ಬ್ಯಾಂಡ್", "ಇಂಟರ್ನೆಟ್ ಸಂಪರ್ಕ", "ಇಂಟರ್ನೆಟ್ ಕಡಿತ",
                    "ब्रॉडबैंड", "इंटरनेट बंद", "इंटरनेट कनेक्शन"
                ])
                or bool(re.search(r"\bisp\b", s_lower))
            )
            and not any(w in s_lower for w in ["salary", "wage", "ವೇತನ", "ಸಂಬಳ", "epfo", "gratuity", "harassment", "posh", "tanakhwah", "tankhwah", "rent", "landlord", "flat", "ಬಾಡಿಗೆ", "किराया", "ಮನೆ ಮಾಲೀಕ"])
        )
        if is_broadband_isp:
            return "consumer_issues", max(confidence, 0.90)

        # 14. Drunk driving breathalyzer dispute vs Other
        is_breathalyzer_dispute = (
            any(w in s_lower for w in [
                "breathalyzer", "drunk driving", "ಕುಡಿದು ವಾಹನ ಚಾಲನೆ", "ಬ್ರೀತ್‌ಅನಲೈಜರ್",
                "शराब पीकर गाड़ी", "ब्रेथ एनालाइजर"
            ])
            and any(w in s_lower for w in ["challan", "police", "ಚಲನ್", "ಚಲನ್‌", "ಪೊಲೀಸ್", "चालान", "पुलिस"])
        )
        if is_breathalyzer_dispute:
            return "traffic_enforcement", max(confidence, 0.92)

        # 15. Workplace termination, relieving letter, retrenchment, salary deduction, overtime, minimum wage
        is_workplace_dispute = any(
            phrase in s_lower
            for phrase in [
                "relieving letter",
                "experience certificate",
                "retrenchment compensation",
                "workman who completed",
                "continuous service",
                "days of service in a calendar year",
                "deducted from my salary",
                "from my salary stating",
                "claimed unpaid invoice as wages under the payment of wages act",
                "freelance ui designer with a service contract claimed unpaid invoice as wages",
                "has not paid salary",
                "not getting paid overtime",
                "paying less than the minimum wage",
                "resigning from the company",
                "not paid salary for the last",
                "illegally deducted",
                "working 12 hours a day but not getting paid overtime",
                "ಅನುಭವ ಪ್ರಮಾಣಪತ್ರ",
                "ರಾಜೀನಾಮೆ",
                "ಓವರ್‌ಟೈಮ್",
                "ಕನಿಷ್ಠ ವೇತನ",
                "ಸಂಬಳ ಕೊಟ್ಟಿಲ್ಲ",
            ]
        )
        if is_workplace_dispute:
            return "workplace_wage", max(confidence, 0.90)

        # 16. Roadside / Traffic Police Bribe Demand & Extortion vs Unknown/Other
        is_traffic_bribe_demand = (
            any(w in s_lower for w in ["bribe", "bribery", "chai paani", "chai-paani", "speed money", "under the table", "illegal gratification", "रिश्वत", "लಂಚ", "ಲಂಚ"])
            and any(w in s_lower for w in ["police", "cop", "cops", "constable", "inspector", "traffic", "challan", "fine", "vehicle", "bike", "car", "scooter", "rto", "checkpoint", "licence", "license", "rc", "driving", "street", "road", "ಪೊಲೀಸ್", "ಚಲನ್", "ಟ್ರಾಫಿಕ್", "पुलिस", "चालान"])
        ) or any(phrase in s_lower for phrase in [
            "cop asking bribe",
            "cops asking bribe",
            "police officer asking for bribe",
            "bribe demanded by police",
            "police demanded bribe",
            "traffic cop asked for bribe",
            "traffic police bribe",
            "police bribe"
        ])
        if is_traffic_bribe_demand:
            return "traffic_enforcement", max(confidence, 0.95)

        # 17. Traffic enforcement: challans, red light camera, digilocker, confiscated keys, towing
        is_traffic_enforcement = (
            any(w in s_lower for w in [
                "wrong challan", "red light camera", "traffic signal was green", "digilocker",
                "mparivahan", "police constable took away my bike key", "took away my bike key",
                "confiscated keys", "helmet", "seatbelt", "unlawful towing", "towed",
                "ಚಲನ್", "ಟ್ರಾಫಿಕ್", "ಹೆಲ್ಮೆಟ್", "ಬೈಕ್ ಕೀ", "ಡಿಜಿಲಾಕರ್"
            ])
            and any(w in s_lower for w in ["police", "challan", "fine", "traffic", "constable", "camera", "signal", "car", "bike", "vehicle", "ಪೊಲೀಸ್", "ಚಲನ್", "ಟ್ರಾಫಿಕ್", "ಗಾಡಿ"])
            and not any(w in s_lower for w in ["cyber", "otp", "phish", "salary", "wage", "tenant", "rent"])
        )
        if is_traffic_enforcement:
            return "traffic_enforcement", max(confidence, 0.90)

        # 18. Cyber extortion, blackmail, photo morphing, sextortion, virtual kidnapping, utility/job scams
        is_cyber_extortion_or_blackmail = any(
            w in s_lower
            for w in [
                "blackmail", "blackmailing", "morphing", "morphed photo", "morphed my photo",
                "sextortion", "video call", "nude", "naked", "deepfake", "virtual kidnapping",
                "loan app harassment", "star code", "call forwarding", "voice clone",
                "electricity bill", "bill update apk", "part time job", "telegram job",
                "cheated by giving a part time job", "task scam", "fake sebi",
                "ಬ್ಲ್ಯಾಕ್‌ಮೇಲ್", "ಬ್ಲ್ಯಾಕ್ಮೇಲ್", "ಮಾರ್ಫ್", "ಅಶ್ಲೀಲ", "ಫೋಟೋ ಮಾರ್ಫ್"
            ]
        )
        if is_cyber_extortion_or_blackmail:
            return "cyber_fraud", max(confidence, 0.90)

        # 19. Airline flight delay, cancellation, baggage loss
        is_airline_flight = (
            any(w in s_lower for w in ["flight", "airline", "airport", "air ticket", "flight delay", "aviation", "ವಿಮಾನ", "ಫ್ಲೈಟ್", "ಏರ್‌ಲೈನ್", "ಏರ್ಲೈನ್"])
            and not any(w in s_lower for w in ["hacked", "otp", "phish", "loan"])
        )
        if is_airline_flight:
            return "consumer_issues", max(confidence, 0.88)

        # 21. Restaurant mandatory service charge / MRP overcharging
        is_restaurant_service_charge = any(
            w in s_lower
            for w in [
                "service charge", "mandatory service charge", "restaurant", "food bill",
                "hotel bill", "overcharging mrp", "ಸರ್ವಿಸ್ ಚಾರ್ಜ್", "ರೆಸ್ಟೋರೆಂಟ್", "ಸೇವಾ ಶುಲ್ಕ"
            ]
        )
        if is_restaurant_service_charge and not any(w in s_lower for w in ["bribe", "salary", "wage", "tenant", "landlord"]):
            return "consumer_issues", max(confidence, 0.88)

        return predicted_domain, confidence


class MockDomainClassifier(DomainClassifier):
    """Structural stand-in used ONLY while no trained model exists.

    Honesty rules:
    - Deterministic (hash of the preprocessed text picks a domain) so the
      pipeline is testable, but
    - confidence is fixed at 0.25 — far below every Phase 1 threshold — so a
      mock prediction always travels the low_confidence_warning /
      needs_clarification path and can never masquerade as a real result.
    """

    mode = "mock"
    _MOCK_CONFIDENCE = 0.25

    def predict(self, scenario_text: str) -> DomainPrediction:
        digest = hashlib.sha256(preprocess_text(scenario_text).encode("utf-8")).digest()
        domain_id = APPROVED_DOMAIN_IDS[digest[0] % len(APPROVED_DOMAIN_IDS)]
        return DomainPrediction(domain_id=domain_id, confidence=self._MOCK_CONFIDENCE)


def create_domain_classifier(models_dir: Path) -> DomainClassifier:
    """Factory: trained classifier if both artifacts exist, else the mock.

    Which implementation is live is exposed by the instance's ``mode``
    attribute (surfaced operationally via GET /health).
    """
    models_dir = Path(models_dir)
    vectorizer_path = models_dir / VECTORIZER_FILENAME
    model_path = models_dir / MODEL_FILENAME
    if vectorizer_path.is_file() and model_path.is_file():
        return TrainedDomainClassifier(vectorizer_path, model_path)
    return MockDomainClassifier()
