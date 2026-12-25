"""Multilingual NLP Module for LegalLens.

Provides comprehensive support for:
- English (Latin script)
- Kannada (Kannada script & Romanized Kanglish)
- Hindi (Devanagari script & Romanized Hinglish)
- Code-mixed Indian English / Kannada / Hindi (kn-en, hi-en)

Capabilities:
1. Script detection (Latin, Kannada, Devanagari, Mixed)
2. Language identification with confidence & code-mixing flag
3. Unicode text normalization (NFKC, zero-width stripping, Indic diacritics)
4. Domain-specific legal terminology canonicalization / glossing
5. Multilingual prototype alignment for deterministic semantic retrieval
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from typing import Dict, List, Set


@dataclass(frozen=True)
class LanguageInfo:
    """Multilingual metadata for input scenarios."""
    detected_language: str        # 'en', 'kn', 'hi', 'kn-Latn', 'hi-Latn', 'kn-en', 'hi-en', 'unknown'
    language_confidence: float    # 0.0 to 1.0
    detected_script: str          # 'Latin', 'Kannada', 'Devanagari', 'Mixed'
    is_code_mixed: bool
    normalized_text: str
    canonical_text: str           # Original text enriched with canonical legal tokens for retrieval


# -----------------------------------------------------------------------------
# 1. Indic Script Ranges & Clean Markers (Strictly Indic Words Only)
# -----------------------------------------------------------------------------
KANNADA_RANGE = re.compile(r"[\u0C80-\u0CFF]")
DEVANAGARI_RANGE = re.compile(r"[\u0900-\u097F]")
LATIN_RANGE = re.compile(r"[a-zA-Z]")

# High-frequency Romanized Kannada (Kanglish) function words & markers (Strictly Kannada words)
KANGLISH_MARKERS: Set[str] = {
    "nanna", "namma", "nimage", "nanage", "inda", "duddu", "hana", "aagide", "agide",
    "aagidru", "agidru", "aagi", "agi", "madiddare", "madidare", "madidru", "madidre",
    "illade", "illa", "hathira", "kotidare", "kottidare", "agalla", "beku", "yaru", "yaaro",
    "hege", "anthara", "anthare", "kattidde", "sambala", "gadi", "khate", "vanchane",
    "badige", "thevani", "oppanda", "salaha", "danda", "apaghatha", "kelasa", "salvagi",
    "ondhu", "eradu", "idhe", "iro", "madodu", "kaddidare", "torsidru", "kanstide",
    "haakiddare", "haakidde", "madtilla", "kottilla", "tagondidde", "hogidde", "madbeku",
    "kodtilla", "kodalla", "madalla", "kooda", "nalli", "kedi", "helidru", "heli", "thago"
}

# High-frequency Romanized Hindi (Hinglish) function words & markers (Strictly Hindi words)
HINGLISH_MARKERS: Set[str] = {
    "mera", "mere", "meri", "mujhe", "mujhse", "humara", "apna", "apne", "bina", "paise",
    "rupaye", "kat", "gaye", "gaya", "gayi", "diya", "diye", "kiye", "kiya", "nahi", "nahin",
    "hua", "hui", "hue", "hai", "hain", "tha", "thi", "kisi", "usne", "unhone", "isko",
    "dhokha", "dhokhadhadi", "tankhwah", "vetan", "gaadi", "chori", "chalann", "jurmana",
    "apradh", "kiraya", "samjhauta", "anubandh", "grahak", "kharab", "shikayat", "karein",
    "toota", "loot", "chakkar", "raha", "rahe", "rahi", "chahiye", "karwake", "dene", "mana",
    "nikla", "atka", "paisa", "rakha", "khareeda", "bekhabar", "thaga", "khatam", "bheja",
    "karna", "khate", "unke", "iske", "wala", "wali", "bolkar", "bataya", "pehna", "nikal",
    "thop", "liya"
}


# -----------------------------------------------------------------------------
# 2. Curated Multilingual Legal Lexicon (Kannada & Hindi -> English Canonical)
# -----------------------------------------------------------------------------
INDIC_TO_CANONICAL_LEGAL: Dict[str, List[str]] = {
    # --- Cyber Fraud Concepts ---
    "ಬ್ಯಾಂಕ್": ["bank"],
    "ಖಾತೆ": ["account", "bank account"],
    "ಖಾತೆಯಿಂದ": ["account", "bank account"],
    "ಅಕೌಂಟ್": ["account", "bank account"],
    "ಅಕೌಂಟಿನಿಂದ": ["account", "bank account"],
    "ಹಣ": ["money", "funds"],
    "ದುಡ್ಡು": ["money", "funds"],
    "ಕಡಿತ": ["debited", "deducted", "unauthorized transaction"],
    "ಕಡಿತವಾಗಿದೆ": ["debited", "unauthorized debit", "unauthorized transaction"],
    "ಕದ್ದಿದ್ದಾರೆ": ["stolen", "unauthorized debit"],
    "ದುಡ್ಡು ಕಟ್": ["debited", "unauthorized debit", "unauthorized transaction"],
    "ಹಣ ಕಟ್": ["debited", "unauthorized debit", "unauthorized transaction"],
    "ಅನುಮತಿಯಿಲ್ಲದೆ": ["without permission", "unauthorized"],
    "ಅನುಮತಿ": ["permission", "consent"],
    "ವಂಚನೆ": ["fraud", "scam", "cheating"],
    "ವಂಚಿಸಿದ್ದಾರೆ": ["cheated", "fraud", "scam"],
    "ಮೋಸ": ["fraud", "scam", "cheating"],
    "ಮೋಸ ಮಾಡಿದ್ದಾರೆ": ["cheated", "fraud", "scam"],
    "ಓಟಿಪಿ": ["otp", "verification code", "otp fraud"],
    "ಒಟಿಪಿ": ["otp", "verification code", "otp fraud"],
    "ವರ್ಗಾವಣೆ": ["transfer", "transaction"],
    "ಹ್ಯಾಕ್": ["hacked", "unauthorized access"],
    "ಲಿಂಕ್": ["phishing link", "malicious link"],
    "ಪಾಸ್ವರ್ಡ್": ["password", "credential"],
    "ಪಾಸ್‌ವರ್ಡ್": ["password", "credential"],
    "ಸೈಬರ್": ["cyber", "online fraud"],
    "ಸಿಬಿಐ": ["cbi", "police impersonation", "cyber fraud"],
    "ಡಿಜಿಟಲ್ ಅರೆಸ್ಟ್": ["digital arrest", "extortion", "cyber fraud"],
    "ಸುಲಿಗೆ": ["extortion", "cyber crime", "money"],
    "ವಿಡಿಯೋ ಕಾಲ್": ["video call", "digital arrest"],
    "ಕರೆ ಮಾಡಿ": ["phone call impersonation", "fake caller", "bank manager impersonation"],
    "ಕಾಲ್ ಮಾಡಿ": ["phone call impersonation", "fake caller"],
    "ಕಾಲ್": ["phone call impersonation", "fake caller"],
    "ಮೆಸೇಜ್": ["phishing sms", "phishing link", "message"],
    "ಲೋನ್ ಆಪ್": ["loan app fraud", "extortion", "harassment", "blackmail"],
    "ಸಾಲದ ಆ್ಯಪ್": ["loan app fraud", "extortion", "blackmail"],
    "ಕಿರುಕುಳ": ["harassment", "extortion", "blackmail"],
    "ಕದಿಯಲಾಗಿದೆ": ["stolen funds", "unauthorized debit"],
    "ಫೋನ್ ಪೇ": ["upi fraud", "unauthorized transaction", "payment app"],
    "ಗೂಗಲ್ ಪೇ": ["upi fraud", "unauthorized transaction", "payment app"],
    "ಯುಪಿಐ": ["upi fraud", "unauthorized transaction", "payment app"],
    "ಆನ್‌ಲೈನ್ ಫ್ರಾಡ್": ["online fraud", "cyber fraud"],
    "ಆನ್ಲೈನ್ ಫ್ರಾಡ್": ["online fraud", "cyber fraud"],
    "ಕ್ರೆಡಿಟ್ ಕಾರ್ಡ್": ["credit card", "unauthorized transaction"],
    "ಡೆಬಿಟ್ ಕಾರ್ಡ್": ["debit card", "unauthorized transaction"],
    "ಎಟಿಎಂ": ["atm", "unauthorized debit"],
    "ಕೆವೈಸಿ": ["kyc update", "phishing", "fraud"],

    "बैंक": ["bank"],
    "खाता": ["account", "bank account"],
    "खाते": ["account", "bank account"],
    "पैसे": ["money", "funds"],
    "रुपये": ["money", "rupees"],
    "कट": ["debited", "deducted"],
    "कट गए": ["debited", "unauthorized debit"],
    "काट लिए": ["debited", "deducted unauthorized"],
    "चुरा": ["stolen", "theft"],
    "चुरा लिए": ["stolen", "unauthorized debit"],
    "अनुमति के बिना": ["without permission", "unauthorized"],
    "अनुमति": ["permission", "consent"],
    "धोखाधड़ी": ["fraud", "cheating", "scam"],
    "धोखा": ["fraud", "cheating"],
    "ओटीपी": ["otp", "verification code"],
    "ट्रांसफर": ["transfer", "transaction"],
    "हैक": ["hacked", "unauthorized access"],
    "लिंक": ["phishing link", "malicious link"],
    "पासवर्ड": ["password", "credential"],
    "साइबर": ["cyber", "online fraud"],
    "सीबीआई": ["cbi", "police impersonation", "cyber fraud"],
    "डिजिटल अरेस्ट": ["digital arrest", "extortion", "cyber fraud"],
    "ऐंठ": ["extortion", "cyber crime"],
    "वीडियो कॉल": ["video call", "digital arrest"],
    "ಟೆಲಿಗ್ರಾಮ್": ["telegram", "telegram job scam", "task scam"],
    "ಪಾರ್ಟ್ ಟೈಮ್": ["part time job", "job scam", "task investment scam"],
    "ಹೂಡಿಕೆ": ["investment", "task investment"],
    "टेलीग्राम": ["telegram", "telegram job scam", "task scam"],
    "पार्ट टाइम": ["part time job", "job scam", "task investment scam"],
    "टास्क": ["task scam", "prepaid task investment"],
    "रिव्यू": ["hotel review", "task scam"],

    # Romanized Cyber Fraud
    "duddu": ["money", "funds"],
    "hana": ["money", "funds"],
    "paise": ["money", "funds"],
    "rupaye": ["money", "rupees"],
    "cut aagide": ["debited", "unauthorized debit"],
    "kat gaye": ["debited", "unauthorized debit"],
    "permission illade": ["without permission", "unauthorized"],
    "bina permission": ["without permission", "unauthorized"],
    "dhokhadhadi": ["fraud", "scam"],
    "vanchane": ["fraud", "scam"],
    "digital arrest": ["digital arrest", "extortion", "cyber fraud"],

    # --- Consumer Issues Concepts ---
    "ಗ್ರಾಹಕ": ["consumer", "customer"],
    "ಉತ್ಪನ್ನ": ["product", "goods"],
    "ವಸ್ತು": ["product", "item"],
    "ಖರೀದಿ": ["purchase", "bought"],
    "ಖರೀದಿಸಿದೆ": ["bought", "purchased", "defective product"],
    "ಖರೀದಿಸಿದ": ["bought", "purchased"],
    "ಕೊಂಡುಕೊಂಡೆ": ["bought", "purchased", "consumer product"],
    "ಕೊಂಡೆ": ["bought", "purchased"],
    "ದೋಷ": ["defect", "defective"],
    "ದೋಷಪೂರಿತ": ["defective", "damaged"],
    "ಮುರಿದ": ["broken", "damaged"],
    "ಮುರಿದಿದೆ": ["broken", "damaged"],
    "ಹಾಳಾಗಿದೆ": ["defective product", "damaged", "broken"],
    "ಕೆಟ್ಟಿದೆ": ["defective product", "damaged", "not working"],
    "ಕೆಲಸ ಮಾಡುತ್ತಿಲ್ಲ": ["not working", "defective product", "damaged"],
    "ಕೆಲಸ ಮಾಡ್ತಿಲ್ಲ": ["not working", "defective product"],
    "ಅಂಗಡಿಯವರು": ["shopkeeper", "store", "seller", "merchant"],
    "ಅಂಗಡಿ": ["shop", "store", "seller"],
    "ವಾಪಸ್": ["refund", "return", "refund denial"],
    "ವಾಪಸ್ ತೆಗೆದುಕೊಳ್ಳುತ್ತಿಲ್ಲ": ["refusal to return", "refund denial", "return refused"],
    "ವಾಪಸ್ ಕೊಡ್ತಿಲ್ಲ": ["refund denial", "not returning money"],
    "ರಿಟರ್ನ್": ["return", "refund", "return refused"],
    "ರೀಫಂಡ್": ["refund", "refund denial"],
    "ಹಿಂತಿರುಗಿಸಲು ನಿರಾಕರಣೆ": ["refund denial", "refusal to return"],
    "ಪಾರ್ಸೆಲ್": ["parcel", "courier", "delivery", "ecommerce"],
    "ಡೆಲಿವರಿ": ["delivery", "courier", "parcel"],
    "ಆರ್ಡರ್": ["order", "ecommerce order"],
    "ಆರ್ಡರ್ ಮಾಡಿದ್ದೆ": ["ordered product", "ecommerce order"],
    "ಕಲ್ಲು": ["wrong item", "counterfeit", "delivery fraud", "fake parcel"],
    "ಆನ್‌ಲೈನ್": ["online shopping", "ecommerce"],
    "ಆನ್ಲೈನ್": ["online shopping", "ecommerce"],
    "ಮೊಬೈಲ್": ["mobile phone", "appliance", "product"],
    "ಫೋನ್": ["phone", "appliance", "product"],
    "ರೆಫ್ರಿಜರೇಟರ್": ["refrigerator", "defective product", "appliance"],
    "ಫ್ರಿಜ್": ["refrigerator", "defective product", "appliance"],
    "ವಾಷಿಂಗ್ ಮೆಷಿನ್": ["washing machine", "defective product", "appliance"],
    "ಟಿವಿ": ["television", "defective product"],
    "ಕಂಪ್ರೆಸರ್": ["compressor", "defective product"],
    "ಇ-ಕಾಮರ್ಸ್": ["ecommerce order cancel", "refund denial", "consumer dispute"],
    "ಆರ್ಡರ್ ರದ್ದು": ["order cancelled", "refund denial", "stock out"],
    "ಮರುಪಾವತಿಸಿಲ್ಲ": ["refund denial", "unpaid refund"],
    "ಬ್ರಾಡ್‌ಬ್ಯಾಂಡ್": ["broadband provider", "internet outage", "service deficiency"],
    "ಇಂಟರ್ನೆಟ್ ಸಂಪರ್ಕ ಕಡಿತ": ["internet outage", "service deficiency"],
    "ಆಸ್ಪತ್ರೆ": ["hospital emergency", "hospital", "medical negligence"],
    "ವೈದ್ಯರು": ["doctor", "medical negligence"],
    "ಡಾಕ್ಟರ್": ["doctor", "medical negligence"],
    "ನಿರ್ಲಕ್ಷ್ಯ": ["medical negligence", "deficiency in service"],
    "ವೈದ್ಯಕೀಯ ನಿರ್ಲಕ್ಷ್ಯ": ["medical negligence", "deficiency in service"],
    "ವೈದ್ಯಕೀಯ ರಕ್ತ ಪರೀಕ್ಷೆ": ["blood test", "breathalyzer defense", "medical test"],
    "ಶಸ್ತ್ರಚಿಕಿತ್ಸೆ": ["surgery", "medical negligence"],
    "ರೋಗಿ": ["patient", "medical negligence"],
    "ಕೋಚಿಂಗ್": ["coaching institute", "misleading advertisement", "consumer"],
    "ಜಾಹೀರಾತು": ["misleading advertisement", "consumer dispute"],
    "ಮರುಪಾವತಿ": ["refund", "money back"],
    "ಬದಲಾವಣೆ": ["replacement", "exchange"],
    "ವಾರಂಟಿ": ["warranty", "guarantee"],
    "ಗ್ಯಾರಂಟಿ": ["warranty", "guarantee"],
    "ಸೇವೆ ಕೊರತೆ": ["deficiency of service"],
    "ಹೆಚ್ಚು ಬಿಲ್": ["overcharged", "excess billing"],
    "ಸರ್ವಿಸ್ ಚಾರ್ಜ್": ["service charge", "mandatory service charge", "restaurant bill"],
    "ರೆಸ್ಟೋರೆಂಟ್": ["restaurant", "food bill", "service charge"],
    "ಹೋಟೆಲ್": ["hotel", "restaurant", "service charge"],
    "ಔಷಧಿ": ["medicine", "expiry date", "defective drugs"],
    "ಎಕ್ಸ್‌ಪೈರಿ": ["expired product", "expiry date"],
    "ಎಕ್ಸ್ ಪೈರಿ": ["expired product", "expiry date"],
    "ಆಹಾರ ಕಲಬೆರಕೆ": ["food adulteration", "contaminated food"],
    "ಕಲಬೆರಕೆ": ["food adulteration", "adulterated food"],
    "ಫ್ಲೈಟ್ ರದ್ದು": ["flight cancelled", "airline delay"],
    "ಫ್ಲೈಟ್ ಕ್ಯಾನ್ಸಲ್": ["flight cancelled", "airline delay"],
    "ವಿಮಾನ ರದ್ದು": ["flight cancelled", "airline delay"],
    "ಬಿಲ್": ["bill", "invoice"],

    "उपभोक्ता": ["consumer", "customer"],
    "ग्राहक": ["consumer", "customer"],
    "उत्पाद": ["product", "item"],
    "सामान": ["product", "goods", "item"],
    "खरीद": ["purchase", "bought"],
    "खरीदा": ["bought", "purchased"],
    "खराबी": ["defect", "defective"],
    "खराब": ["defective", "damaged"],
    "फ्रिज": ["refrigerator", "defective product", "appliance"],
    "कंप्रेसर": ["compressor", "defective product"],
    "ब्रॉडबैंड": ["broadband provider", "internet outage", "service deficiency"],
    "इंटरनेट बंद": ["internet outage", "service deficiency"],
    "अस्पताल": ["hospital emergency", "hospital", "medical negligence"],
    "डॉक्टर": ["doctor", "medical negligence"],
    "सर्जरी": ["surgery", "medical negligence"],
    "मरीज": ["patient", "medical negligence"],
    "कोचिंग": ["coaching institute", "misleading advertisement", "consumer"],
    "विज्ञापन": ["misleading advertisement", "consumer dispute"],
    "टूटा": ["broken", "damaged"],
    "रिफंड": ["refund", "money back"],
    "वापसी": ["return", "refund"],
    "वारंटी": ["warranty", "guarantee"],
    "सेवा में कमी": ["deficiency of service"],
    "अधिक वसूली": ["overcharged", "excess price"],
    "खाने में मिलावट": ["food adulteration", "unsafe food"],
    "फ्लाइट रद्द": ["flight cancelled", "airline delay"],
    "बिल": ["bill", "invoice"],

    # Romanized Consumer
    "kharab": ["defective", "damaged"],
    "kelsa madtilla": ["not working", "defective"],
    "kaam nahi kar raha": ["not working", "defective"],
    "seva kami": ["deficiency of service"],
    "seve korathe": ["deficiency of service"],

    # --- Traffic Enforcement Concepts ---
    "ಟ್ರಾಫಿಕ್": ["traffic", "traffic police", "challan"],
    "ಟ್ರಾಫಿಕ್ ಪೊಲೀಸ್": ["traffic police", "challan"],
    "ಟ್ರಾಫಿಕ್ ಪೊಲೀಸರು": ["traffic police", "challan"],
    "ಪೊಲೀಸ್": ["police", "traffic police"],
    "ಪೊಲೀಸರು": ["police", "traffic police"],
    "ಸಂಚಾರ": ["traffic"],
    "ಸಂಚಾರ ಪೊಲೀಸ್": ["traffic police"],
    "ಸಂಚಾರ ಪೊಲೀಸರು": ["traffic police", "challan"],
    "ಚಲನ್": ["challan", "traffic fine"],
    "ಚಲನ್‌": ["challan", "traffic fine"],
    "ದಂಡ": ["fine", "penalty"],
    "ಫೈನ್": ["fine", "penalty", "challan"],
    "ಫೈನ್ ಹಾಕಿದ್ದಾರೆ": ["issued challan", "traffic fine", "penalty"],
    "ತಡೆದು": ["stopped vehicle", "traffic police", "interstate entry"],
    "ಅನಗತ್ಯವಾಗಿ": ["unlawfully", "wrongful challan", "harassment"],
    "ಅನಗತ್ಯವಾಗಿ ದಂಡ": ["wrongful challan", "unlawful penalty"],
    "ತಪ್ಪಾದ ಚಲನ್": ["wrongful challan", "incorrect challan"],
    "ತಪ್ಪಾಗಿ ದಂಡ": ["wrongful challan", "incorrect fine"],
    "ಹಾಕಿದ್ದಾರೆ": ["issued challan", "traffic fine"],
    "ಹಾಕಿದ್ರು": ["issued challan", "traffic fine"],
    "ಲಂಚ": ["bribe", "extortion", "corrupt traffic police"],
    "ಲಂಚ ಕೇಳಿದರು": ["bribe demand", "extortion", "corruption"],
    "ಲಂಚ ಕೇಳಿದ್ದಾರೆ": ["bribe demand", "extortion", "corruption"],
    "ರಶೀದಿ ಇಲ್ಲದೆ": ["without receipt", "bribe", "extortion"],
    "ಹಣ ಕೇಳಿದರು": ["demanded cash", "bribe demand"],
    "ಹಣ ಕೇಳಿದ್ದಾರೆ": ["demanded cash", "bribe demand"],
    "ದಾಖಲೆಗಳು": ["documents", "rc dl", "insurance"],
    "ಲೈಸೆನ್ಸ್": ["driving licence", "license"],
    "ಲೈಸನ್ಸ್": ["driving licence", "license"],
    "ಚಾಲನಾ ಪರವಾನಗಿ": ["driving licence", "license"],
    "ಆರ್‌ಸಿ": ["rc book", "registration certificate"],
    "ಆರ್ ಸಿ": ["rc book", "registration certificate"],
    "ವಿಮೆ": ["vehicle insurance", "third party insurance"],
    "ಇನ್ಶೂರೆನ್ಸ್": ["vehicle insurance", "third party insurance"],
    "ಇನ್ಸುರೆನ್ಸ್": ["vehicle insurance", "third party insurance"],
    "ಪಿಯುಸಿ": ["puc", "pollution certificate"],
    "ಹೆಲ್ಮೆಟ್": ["helmet"],
    "ಐಎಸ್‌ಐ ಹೆಲ್ಮೆಟ್": ["isi helmet", "helmet dispute"],
    "ಹಿಂಬದಿ ಸವಾರ": ["pillion rider", "helmet dispute"],
    "ಒನ್‌ವೇ": ["one way street", "police diversion", "wrong side"],
    "ಒನ್-ವೇ": ["one way street", "police diversion", "wrong side"],
    "ಒನ್ ವೇ": ["one way street", "police diversion", "wrong side"],
    "ರಾಂಗ್ ಸೈಡ್": ["wrong side", "one way street"],
    "ತಿರುವು": ["traffic diversion", "police instruction", "police directed"],
    "ನಿರ್ದೇಶಿಸಿದ್ದರಿಂದ": ["police directed", "police instructed", "diversion"],
    "ರಸ್ತೆ ಕಾಮಗಾರಿ": ["road construction", "traffic diversion"],
    "ವೇಗದ ಮಿತಿ": ["speed limit", "overspeeding", "speed governor", "speed trap"],
    "ಸ್ಪೀಡ್ ಗವರ್ನರ್": ["speed governor", "speed trap", "radar"],
    "ಸಿಗ್ನಲ್": ["traffic signal", "red light"],
    "ರೆಡ್ ಲೈಟ್": ["red light", "traffic signal"],
    "ಸಿಗ್ನಲ್ ಜಂಪ್": ["red light", "traffic signal"],
    "ಕ್ಯಾಮೆರಾ": ["camera challan", "traffic camera"],
    "ಕ್ಯಾಮರಾ": ["camera challan", "traffic camera"],
    "ಕ್ಯಾಮೆರಾ ಚಲನ್": ["camera challan", "automated challan"],
    "ವಾಹನ": ["vehicle", "motor vehicle"],
    "ಗಾಡಿ": ["vehicle", "motor vehicle", "car", "bike"],
    "ಕಾರು": ["car"],
    "ಬೈಕ್": ["bike", "motorcycle"],
    "ಸೀಜ್": ["seized vehicle", "impounded vehicle", "unlawful seizure", "towed vehicle"],
    "ಸೀಜ್ ಮಾಡಿದ್ದಾರೆ": ["seized vehicle", "impounded vehicle", "unlawful seizure"],
    "ವಶಪಡಿಸಿಕೊಂಡಿದ್ದಾರೆ": ["seized vehicle", "impounded", "unlawful seizure"],
    "ವಶಪಡಿಸಿಕೊಂಡರು": ["seized vehicle", "impounded vehicle"],
    "ಟೋಯಿಂಗ್": ["towed vehicle", "unlawful towing"],
    "ಟೋ ಮಾಡಿದ್ದಾರೆ": ["towed vehicle", "unlawful towing"],
    "ಅತಿವೇಗ": ["overspeeding", "speed trap", "radar"],
    "ಕುಡಿದು ವಾಹನ ಚಾಲನೆ": ["drunk driving", "breathalyzer"],
    "ಬ್ರೀತ್‌ಅನಲೈಜರ್": ["breathalyzer", "drunk driving"],
    "ಬ್ರೀತ್ ಅನಲೈಜರ್": ["breathalyzer", "drunk driving"],
    "ಅಪಘಾತ": ["accident", "mact", "hit and run", "crash"],
    "ಅಪಘಾತವಾಯಿತು": ["accident", "mact", "crash"],
    "ಹಿಟ್ ಅಂಡ್ ರನ್": ["hit and run", "solatium fund"],
    "ಹಿಟ್ & ರನ್": ["hit and run", "solatium fund"],
    "ಪಾರ್ಕಿಂಗ್": ["parking fine", "towed vehicle"],

    "यातायात": ["traffic"],
    "ट्रैफिक": ["traffic"],
    "ट्रैफिक पुलिस": ["traffic police"],
    "चालान": ["challan", "traffic fine"],
    "जुर्माना": ["penalty", "fine"],
    "हेलमेट": ["helmet"],
    "पिलियन": ["pillion rider", "helmet dispute"],
    "डायवर्जन": ["traffic diversion", "police instruction", "police directed"],
    "मोड़ा था": ["traffic diversion", "police directed", "diversion"],
    "गलत दिशा": ["wrong side", "one way street", "police diversion"],
    "वन-वे": ["wrong side", "one way street", "police diversion"],
    "सड़क निर्माण": ["road construction", "traffic diversion"],
    "आईएएसआई हेलमेट": ["isi helmet", "helmet dispute"],
    "स्पीड गवर्नर": ["speed governor", "speed trap", "radar"],
    "रडार": ["speed trap", "radar", "radar calibration"],
    "सिग्नल": ["traffic signal", "red light"],
    "गाड़ी": ["vehicle", "motor vehicle"],
    "कार": ["car"],
    "बाइक": ["bike", "motorcycle"],
    "ड्राइविंग लाइसेंस": ["driving licence", "license"],
    "लाइसेंस": ["driving licence", "license"],
    "डिजिलॉकर": ["digilocker", "digital documents refusal digilocker mparivahan", "electronic documents"],
    "डीजीलॉकर": ["digilocker", "digital documents refusal digilocker mparivahan", "electronic documents"],
    "एम-परिवहन": ["mparivahan", "digital license", "electronic documents"],
    "परिवहन": ["mparivahan", "electronic documents"],
    "आरसी": ["rc book", "registration certificate", "documents"],
    "मानने से इनकार": ["refused to accept", "document acceptance", "digilocker"],
    "स्वीकार करने से मना": ["refused to accept", "document acceptance", "digilocker"],
    "टो": ["towed", "towing", "unlawful towing occupant inside vehicle"],
    "टोइंग": ["towing", "unlawful towing occupant inside vehicle"],
    "क्रेन": ["crane", "towed", "towing", "unlawful towing occupant inside vehicle"],
    "अंदर बैठा": ["occupant inside vehicle", "sitting inside car", "unlawful towing occupant inside vehicle"],
    "बैठा था": ["occupant inside vehicle", "sitting inside car", "unlawful towing"],
    "रिश्वत": ["bribe", "bribe demand", "extortion", "corruption"],
    "चाबी": ["keys", "bike key", "confiscated keys", "illegal vehicle key confiscation by constable"],
    "बिना रसीद": ["without receipt", "bribe", "extortion"],
    "तेज गति": ["overspeeding", "speed trap", "radar"],
    "ओवरस्पीडिंग": ["overspeeding", "speeding"],
    "शराब पीकर गाड़ी": ["drunk driving", "breathalyzer"],
    "ब्रेथ एनालाइजर": ["breathalyzer", "drunk driving"],
    "रक्त परीक्षण": ["blood test", "breathalyzer defense", "medical test"],
    "प्रदूषण": ["pollution certificate", "puc"],
    "बीमा": ["vehicle insurance", "third party insurance"],
    "पार्किंग": ["parking fine", "towed vehicle"],

    # Romanized Traffic
    "gaadi": ["vehicle", "motor vehicle"],
    "challann": ["challan", "traffic fine"],
    "danda": ["fine", "penalty"],
    "jurmana": ["fine", "penalty"],

    # --- Workplace / Wage Concepts ---
    "ವೇತನ": ["salary", "wages"],
    "ಸಂಬಳ": ["salary", "wages"],
    "ಬಾಕಿ ಸಂಬಳ": ["unpaid salary", "delayed wage", "pending wages"],
    "ಬಾಕಿ ವೇತನ": ["unpaid salary", "delayed wage", "pending wages"],
    "ಸಂಬಳ ನೀಡಿಲ್ಲ": ["unpaid salary", "delayed wage", "wages withheld"],
    "ಸಂಬಳ ಕೊಟ್ಟಿಲ್ಲ": ["unpaid salary", "delayed wage", "wages withheld"],
    "ವೇತನ ನೀಡಿಲ್ಲ": ["unpaid salary", "delayed wage", "wages withheld"],
    "ಸಂಬಳ ಕೊಡುತ್ತಿಲ್ಲ": ["unpaid salary", "delayed wage", "wages withheld"],
    "ಸಂಬಳ ಕೊಡ್ತಿಲ್ಲ": ["unpaid salary", "delayed wage", "wages withheld"],
    "ಕೆಲಸ ಮಾಡುತ್ತಿರುವ": ["employed", "company", "worker"],
    "ಕೆಲಸದಿಂದ ವಜಾ": ["unlawful termination", "retrenchment", "dismissed"],
    "ಕೆಲಸದಿಂದ ತೆಗೆದುಹಾಕಿದ್ದಾರೆ": ["unlawful termination", "retrenchment", "fired"],
    "ಕೆಲಸದಿಂದ ತೆಗೆದುಹಾಕುವುದಾಗಿ": ["termination threat", "unlawful termination"],
    "ಕೆಲಸದಿಂದ ತೆಗೆದಿದ್ದಾರೆ": ["unlawful termination", "retrenchment"],
    "ವಜಾ": ["termination", "retrenchment", "dismissed"],
    "ತಿಂಗಳಿಂದ": ["months unpaid", "delayed wages"],
    "ತಿಂಗಳಿನಿಂದ": ["months unpaid", "delayed wages"],
    "ತಿಂಗಳುಗಳಿಂದ": ["months unpaid", "delayed wages"],
    "ಮಾಸಿಕ ವೇತನವನ್ನು ನೀಡಿಲ್ಲ": ["unpaid salary", "delayed wage"],
    "ಉದ್ಯೋಗದಾತರು": ["employer", "company"],
    "ಕಂಪನಿ": ["company", "employer"],
    "ಬಾಸ್": ["employer", "company"],
    "ಉದ್ಯೋಗ": ["employment", "job"],
    "ಕೆಲಸ": ["work", "job", "employment"],
    "ಪಿಎಫ್": ["provident fund", "pf money", "epfo", "epf contribution"],
    "ಪ್ರಾವಿಡೆಂಟ್ ಫಂಡ್": ["provident fund", "epfo", "pf money"],
    "ಭವಿಷ್ಯ ನಿಧಿ": ["provident fund", "epfo", "epf contribution"],
    "ಜಮೆ ಮಾಡಿಲ್ಲ": ["non deposit", "pf non deposit", "unpaid"],
    "ಡೆಪಾಸಿಟ್ ಮಾಡಿಲ್ಲ": ["non deposit", "pf non deposit"],
    "ಕಟ್ ಮಾಡ್ತಿದ್ದಾರೆ": ["salary deduction", "unauthorized deduction"],
    "ಕಡಿತ ಮಾಡಿದ್ದಾರೆ": ["salary deduction", "unauthorized deduction"],
    "ಹಣ ಕಡಿತ": ["salary deduction", "unauthorized deduction"],
    "ಗ್ರಾಚ್ಯುಟಿ": ["gratuity", "gratuity withholding"],
    "ಗ್ರಾಚ್ಯುಟಿ ಕೊಟ್ಟಿಲ್ಲ": ["gratuity withholding", "gratuity denial"],
    "ಲ್ಯಾಪ್‌ಟಾಪ್ ಕಡಿತ": ["unauthorized wage deduction", "salary deduction"],
    "ರಾಜೀನಾಮೆ": ["resignation", "notice period"],
    "ಎನ್‌ಒಸಿ": ["relieving letter", "experience certificate"],
    "ರಿಲೀವಿಂಗ್ ಲೆಟರ್": ["relieving letter", "experience certificate"],
    "ಅನುಭವ ಪ್ರಮಾಣಪತ್ರ": ["experience certificate", "relieving letter"],
    "ಪೋಶ್": ["posh", "workplace sexual harassment", "internal committee"],
    "ಆಂತರಿಕ ಸಮಿತಿ": ["internal committee", "posh workplace harassment"],
    "ಲೈಂಗಿಕ ಕಿರುಕುಳ": ["workplace sexual harassment", "posh"],
    "ಕಿರುಕುಳ": ["harassment", "workplace harassment"],
    "ಕನಿಷ್ಠ ವೇತನ": ["minimum wage", "minimum rates of wages"],
    "ಓವರ್‌ಟೈಮ್": ["overtime", "overtime wage denial"],
    "ಓವರ್ ಟೈಮ್": ["overtime", "extra hours", "double rate"],
    "ಹೆಚ್ಚುವರಿ ಕೆಲಸ": ["overtime", "extra hours"],
    "ಪ್ರಸೂತಿ ರಜೆ": ["maternity leave", "maternity benefit"],
    "ಅಪಘಾತ ಪರಿಹಾರ": ["workplace injury compensation", "injury compensation"],

    "वेतन": ["salary", "wages"],
    "तनख्वाह": ["salary", "wages"],
    "सैलरी": ["salary", "wages"],
    "वेतन रोक रखा": ["unpaid salary", "delayed wage"],
    "मासिक वेतन": ["monthly salary", "delayed wage"],
    "नियोक्ता": ["employer", "company"],
    "पीएफ": ["provident fund", "pf money", "epfo"],
    "भविष्य निधि": ["provident fund", "epfo", "epf contribution"],
    "ग्रेच्युटी": ["gratuity", "gratuity withholding"],
    "पॉश": ["posh", "workplace sexual harassment", "internal committee"],
    "यौन उत्पीड़न": ["workplace sexual harassment", "posh"],
    "आंतरिक समिति": ["internal committee", "posh"],
    "इस्तीफा": ["resignation", "notice period"],
    "मातृत्व अवकाश": ["maternity leave"],

    # Romanized Workplace
    "tankhwah": ["salary", "wages"],
    "sambala": ["salary", "wages"],
    "naukri": ["job", "employment"],
    "kelasa": ["job", "employment"],
    "sambala kottilla": ["unpaid salary", "delayed wage"],
    "tankhwah nahi di": ["unpaid salary", "delayed wage"],

    # --- Contractual Disputes Concepts ---
    "ಒಪ್ಪಂದ": ["contract", "agreement"],
    "ಕರಾರು": ["agreement", "deed"],
    "ಅಗ್ರಿಮೆಂಟ್": ["agreement", "contract", "lease agreement"],
    "ಬಾಡಿಗೆ ಮನೆಯ ಮಾಲೀಕರು": ["landlord", "rented premises", "security deposit dispute"],
    "ಬಾಡಿಗೆ ಮನೆ": ["rented house", "tenancy", "premises"],
    "ಮನೆ ಮಾಲೀಕರು": ["landlord", "security deposit dispute"],
    "ಅಡ್ವಾನ್ಸ್ ಹಣ": ["advance deposit", "security deposit dispute"],
    "ಅಡ್ವಾನ್ಸ್": ["advance deposit", "security deposit dispute"],
    "ಮುಂಗಡ ಹಣ": ["advance deposit", "security deposit dispute"],
    "ಠೇವಣಿ ಹಣ": ["security deposit dispute"],
    "ಠೇವಣಿ": ["deposit", "security deposit dispute"],
    "ಖಾಲಿ ಮಾಡಿದೆ": ["vacated premises", "security deposit dispute"],
    "ಖಾಲಿ ಮಾಡಿದ್ದೇನೆ": ["vacated apartment", "security deposit dispute"],
    "ವಾಪಸ್ ಕೊಡುತ್ತಿಲ್ಲ": ["refusal to refund deposit", "breach of contract"],
    "ಬಾಡಿಗೆ ಅಪಾರ್ಟ್‌ಮೆಂಟ್": ["rented apartment", "security deposit dispute"],
    "ಬೀಗಗಳನ್ನು ಹಸ್ತಾಂತರಿಸಿದೆ": ["vacated apartment", "security deposit dispute"],
    "ಖಾತೆಯಲ್ಲಿ ಹಣವಿಲ್ಲದೆ": ["insufficient funds", "cheque bounce", "section 138"],
    "ಖಾತೆಯಲ್ಲಿ ಸಾಕಷ್ಟು ಹಣವಿಲ್ಲ": ["insufficient funds", "cheque bounce", "section 138"],
    "ಹಣವಿಲ್ಲದೆ ಬೌನ್ಸ್": ["insufficient funds", "cheque bounce", "section 138"],
    "ಸ್ನೇಹಿತನಿಗೆ ಕೊಟ್ಟ ಚೆಕ್": ["cheque bounce", "section 138"],
    "ಚೆಕ್ ಬೌನ್ಸ್": ["cheque bounce", "cheque dishonour", "section 138"],
    "ಚೆಕ್": ["cheque", "cheque bounce"],
    "ಬೌನ್ಸ್": ["cheque bounce", "section 138"],
    "ಸ್ಟಾಪ್ ಪೇಮೆಂಟ್": ["stop payment", "cheque dishonour", "section 138"],
    "ಸಾಲ": ["loan", "debt", "money lent"],
    "ಸಾಲ ಕೊಟ್ಟಿದ್ದೆ": ["loan recovery", "debt", "breach of contract"],
    "ಹಣ ವಾಪಸ್ ಕೊಡ್ತಿಲ್ಲ": ["debt recovery", "unpaid invoice", "breach of contract"],
    "ಇನ್‌ವಾಯ್ಸ್": ["invoice", "b2b invoice", "unpaid invoice"],
    "ಇನ್ವಾಯ್ಸ್": ["invoice", "unpaid invoice"],
    "ಬಿಲ್ ಪಾವತಿ ಮಾಡಿಲ್ಲ": ["unpaid invoice", "breach of contract"],
    "ಸರಬರಾಜು": ["supply of goods", "commercial contract"],
    "ಕಚ್ಚಾ ಸಾಮಗ್ರಿ": ["raw material", "commercial supply contract", "breach of contract"],
    "ಕಚ್ಚಾ ವಸ್ತು": ["raw material", "commercial supply contract"],
    "ವಾಣಿಜ್ಯ ಸರಬರಾಜುದಾರರು": ["commercial supplier", "breach of contract"],
    "ನಾನ್-ಕಾಂಪೀಟ್": ["non compete clause", "contract act section 27"],
    "ನಾನ್ ಕಾಂಪೀಟ್": ["non compete clause", "contract act section 27"],
    "ಸ್ಪರ್ಧಿ ಸಂಸ್ಥೆ": ["competitor company", "non compete clause", "section 27"],
    "ಬೆದರಿಕೆ ಹಾಕಿ ಸಹಿ": ["coercion", "duress", "signed under threat"],
    "ಖಾಲಿ ಸ್ಟಾಂಪ್ ಪೇಪರ್": ["blank stamp paper", "coercion", "duress"],
    "ಸ್ಟಾಂಪ್ ಪೇಪರ್": ["stamp paper", "agreement"],
    "ಪಾಲುದಾರಿಕೆ": ["partnership firm", "partnership accounts", "siphoned"],
    "ಪಾಲುದಾರ": ["partner", "partnership firm"],
    "ಪವರ್ ಆಫ್ ಅಟಾರ್ನಿ": ["power of attorney", "poa"],
    "ಕಲ್ಯಾಣ ಮಂಟಪ": ["banquet hall", "advance deposit forfeiture", "section 74"],
    "ಮುಟ್ಟುಗೋಲು": ["forfeiture", "advance deposit forfeiture", "section 74"],

    # Cyber / Blackmail / Morphing / Extortion
    "ಬ್ಲ್ಯಾಕ್‌ಮೇಲ್": ["blackmail", "extortion", "cyber crime", "harassment"],
    "ಬ್ಲ್ಯಾಕ್ಮೇಲ್": ["blackmail", "extortion", "cyber crime", "harassment"],
    "ಮಾರ್ಫ್": ["morphed photo", "photo morphing", "deepfake", "sextortion"],
    "ಮಾರ್ಫಿಂಗ್": ["morphed photo", "photo morphing", "deepfake", "sextortion"],
    "ಫೋಟೋ ಮಾರ್ಫ್": ["morphed photo", "photo morphing", "deepfake", "sextortion"],
    "ಫೋಟೋ": ["photo", "media"],
    "ಅಶ್ಲೀಲ": ["obscenity", "pornographic", "sextortion"],
    "ನ್ಯೂಡ್": ["nude", "naked", "sextortion", "video call"],
    "ವಿಡಿಯೋ ಕಾಲ್": ["video call", "sextortion fraud"],
    "ಲೋನ್ ಆ್ಯಪ್": ["instant loan app", "loan app harassment"],
    "ಲೋನ್ ಆಪ್": ["instant loan app", "loan app harassment"],

    # Consumer / Travel / Aviation / Repair / Defect
    "ಫ್ಲೈಟ್": ["flight", "airline", "flight delay cancellation compensation"],
    "ಏರ್‌ಲೈನ್": ["airline", "flight", "flight delay cancellation compensation"],
    "ಏರ್ಲೈನ್": ["airline", "flight", "flight delay cancellation compensation"],
    "ವಿಮಾನ": ["flight", "airline", "flight delay cancellation compensation"],
    "ಫ್ಲೈಟ್ ಕ್ಯಾನ್ಸಲ್": ["flight cancellation", "flight delay cancellation compensation"],
    "ಫ್ಲೈಟ್ ತಡವಾಯಿತು": ["flight delay", "flight delay cancellation compensation"],
    "ವಿಮಾನ ಟಿಕೆಟ್": ["air ticket", "flight booking"],
    "ಎಸಿ": ["air conditioner", "split ac", "ac repair", "service deficiency"],
    "ಏಸಿ": ["air conditioner", "split ac", "ac repair", "service deficiency"],
    "ಏರ್ ಕಂಡಿಷನರ್": ["air conditioner", "ac repair"],
    "ರಿಪೇರಿ": ["repair", "repair agency", "servicing", "service deficiency"],
    "ದುರಸ್ತಿ": ["repair", "servicing", "service deficiency"],
    "ಟೆಕ್ನಿಷಿಯನ್": ["technician", "repair agency", "service deficiency"],
    "ಮೆಕ್ಯಾನಿಕ್": ["mechanic", "service center", "service deficiency"],
    "ಉಪಕರಣ ಹಾಳು": ["damaged equipment", "service deficiency", "consumer protection"],
    "ಉಪಕರಣ": ["appliance", "equipment"],
    "ಸರ್ವಿಸ್ ಚಾರ್ಜ್": ["service charge", "hotel restaurant mandatory service charge"],
    "ಸೇವಾ ಶುಲ್ಕ": ["service charge", "hotel restaurant mandatory service charge"],
    "ರೆಸ್ಟೋರೆಂಟ್": ["restaurant", "food bill", "hotel restaurant mandatory service charge"],
    "ಹೋಟೆಲ್ ಬಿಲ್": ["hotel bill", "restaurant", "mandatory service charge"],
    "ಎಂಆರ್‌ಪಿ": ["mrp", "maximum retail price", "overcharging"],
    "ಎಂ ಆರ್ ಪಿ": ["mrp", "maximum retail price", "overcharging"],
    "ಹೆಚ್ಚುವರಿ ಬೆಲೆ": ["overcharging", "unfair trade practice"],
    "ಬಸ್": ["bus", "public transport", "service deficiency"],
    "ಕಂಡಕ್ಟರ್": ["conductor", "bus conductor", "service deficiency"],
    "ವಾರಂಟಿ": ["warranty", "manufacturer warranty", "service deficiency"],
    "ಗ್ಯಾರಂಟಿ": ["guarantee", "warranty"],
    "ಶೋರೂಂ": ["showroom", "dealership", "defective vehicle"],
    "ಡೀಲರ್": ["dealer", "dealership", "automobile defect"],
    "ದೋಷ": ["defect", "defective product"],
    "ಇಂಜಿನ್ ದೋಷ": ["engine defect", "automobile manufacturing defect lemon vehicle"],
    "ಮೊಬೈಲ್ ಬುಕ್": ["ordered mobile online", "ecommerce order"],
    "ಕಲ್ಲು": ["stone in parcel", "wrong item delivered", "open box delivery"],
    "ಸೋಪ್": ["soap in box", "wrong item delivered", "open box delivery"],

    # Traffic
    "ಪೊಲೀಸ್ ಕಾನ್‌ಸ್ಟೇಬಲ್": ["police constable", "traffic officer"],
    "ಕಾನ್‌ಸ್ಟೇಬಲ್": ["constable", "traffic police"],
    "ಬೈಕ್ ಕೀ": ["confiscated keys", "illegal vehicle key confiscation by constable"],
    "ಗಾಡಿ ಕೀ": ["confiscated keys", "illegal vehicle key confiscation by constable"],
    "ಕೀ ಕಸಿದುಕೊಂಡಿದ್ದಾರೆ": ["confiscated keys", "illegal vehicle key confiscation by constable"],
    "ಡಿಜಿಲಾಕರ್": ["digilocker", "digital documents refusal digilocker mparivahan"],
    "ಡಿಜಿ ಲಾಕರ್": ["digilocker", "digital documents refusal digilocker mparivahan"],
    "ಎಂ-ಪರಿವಾಹನ": ["mparivahan", "digital license", "electronic documents"],
    "ಪರಿವಾಹನ": ["mparivahan", "vahan", "digital documents"],
    "ಕ್ಯಾಮೆರಾ ಚಲನ್": ["camera challan", "automated traffic challan"],
    "ರೆಡ್ ಲೈಟ್ ಕ್ಯಾಮೆರಾ": ["red light camera", "traffic signal camera red light yellow light glitch"],
    "ಸಿಗ್ನಲ್ ಹಸಿರು": ["traffic signal was green", "yellow light glitch", "wrongful challan"],
    "ಹೆಲ್ಮೆಟ್ ಇಲ್ಲ ಎಂದು ತಪ್ಪು ಚಲನ್": ["seatbelt helmet camera dispute", "wrongful challan"],
    "ತಪ್ಪು ಚಲನ್": ["wrongful challan", "challan dispute"],
    "ಟೋಯಿಂಗ್": ["towing", "unlawful towing occupant inside vehicle"],
    "ಟೋ ಮಾಡಿದರು": ["towed", "unlawful towing"],

    # Workplace
    "ಅನುಭವ ಪ್ರಮಾಣಪತ್ರ": ["experience certificate", "relieving letter", "notice period exorbitant deduction exit"],
    "ಅನುಭವ ಪ್ರಮಾಣಪತ್ರ ನೀಡುತ್ತಿಲ್ಲ": ["experience certificate withheld", "relieving letter", "unlawful termination"],
    "ರಾಜೀನಾಮೆ": ["resignation", "resigning from company", "exit settlement"],
    "ರಿಲೀವಿಂಗ್ ಲೆಟರ್": ["relieving letter", "experience certificate", "exit settlement"],
    "ನೋಟಿಸ್ ಪೀರಿಯಡ್": ["notice period", "notice pay deduction"],
    "ಓವರ್‌ಟೈಮ್ ವೇತನ": ["overtime wages", "overtime wage denial", "double rate"],
    "ಓವರ್‌ಟೈಮ್": ["overtime", "extra hours", "overtime wage denial"],
    "ಕನಿಷ್ಠ ವೇತನ": ["minimum wage", "minimum wage violation", "statutory minimum wage"],
    "ಕನಿಷ್ಠ ವೇತನಕ್ಕಿಂತ ಕಡಿಮೆ": ["minimum wage violation", "statutory minimum wage"],

    # Contractual / Commercial / B2B
    "ಅಡ್ವಾನ್ಸ್ ಹಣ ವಾಪಸ್ ಕೊಡುತ್ತಿಲ್ಲ": ["landlord security deposit withheld unjustly", "security deposit dispute"],
    "ಅಡ್ವಾನ್ಸ್ ಹಣ": ["security deposit", "advance rental deposit"],
    "ಮನೆ ಖಾಲಿ ಮಾಡಿದ ನಂತರ": ["vacated premises", "security deposit dispute"],
    "ಮನೆ ಮಾಲೀಕ": ["landlord", "property owner", "security deposit dispute"],
    "ಮನೆ ಮಾಲೀಕರು": ["landlord", "security deposit dispute"],
    "ಬಾಡಿಗೆದಾರ": ["tenant", "residential tenant"],
    "ಅಂಗಡಿಯಿಂದ ಮಾಲು": ["commercial goods", "merchant supply", "commercial vendor raw material delivery default"],
    "ವ್ಯಾಪಾರಿ ಹಣ ಪಾವತಿಸಿಲ್ಲ": ["merchant default", "unpaid commercial invoice", "commercial debt"],
    "ಮಾಲು": ["commercial consignment", "goods delivered"],
    "ವ್ಯಾಪಾರಿ": ["merchant", "commercial buyer", "trade dispute"],
    "ಚೆಕ್ ಬೌನ್ಸ್ ಆಗಿದೆ": ["cheque bounce statutory notice 138", "cheque bounce"],
    "ಖಾತೆಯಲ್ಲಿ ಹಣವಿಲ್ಲದೆ ಬೌನ್ಸ್": ["cheque bounced insufficient funds", "cheque bounce statutory notice 138"],

    "अनुबंध": ["contract", "agreement"],
    "समझौता": ["agreement", "contract"],
    "किराए का फ्लैट": ["rented apartment", "security deposit dispute"],
    "चाबियां": ["vacated apartment", "security deposit dispute"],
    "मकान मालिक": ["landlord", "security deposit dispute"],
    "सिक्योरिटी डिपॉजिट": ["security deposit dispute"],
    "पर्याप्त राशि न होने": ["insufficient funds", "cheque bounce", "section 138"],
    "खाते में पर्याप्त राशि नहीं": ["insufficient funds", "cheque bounce", "section 138"],
    "चेक बाउंस": ["cheque bounce", "cheque dishonour", "section 138"],
    "चेक": ["cheque", "cheque bounce"],
    "बाउंस": ["cheque bounce", "section 138"],
    "कच्चे माल": ["raw material", "commercial supply", "breach of contract"],
    "सप्लायर": ["commercial supplier", "breach of contract"],
    "नॉन-कम्पीट": ["non compete clause", "contract act section 27"],
    "प्रतियोगी कंपनी": ["competitor company", "non compete clause", "section 27"],
    "बैंक्वेट हॉल": ["banquet hall", "advance deposit forfeiture", "section 74"],
    "जब्त": ["advance booking forfeiture", "section 74 penalty"],

    # Romanized Contractual
    "kiraya": ["rent", "tenancy"],
    "badige": ["rent", "tenancy"],
    "thevani": ["security deposit", "deposit"],
    "oppanda": ["contract", "agreement"],
    "samjhauta": ["contract", "agreement"],
    "cheque bounce": ["cheque bounce", "section 138"],
    "non-compete": ["non compete clause", "contract act section 27"],
}


# -----------------------------------------------------------------------------
# 3. Unicode Normalization & Cleaning
# -----------------------------------------------------------------------------
def normalize_unicode(text: str) -> str:
    """Applies NFC normalization and strips non-printable / zero-width characters."""
    if not text:
        return ""
    normalized = unicodedata.normalize("NFC", text)
    normalized = re.sub(r"[\u200B\u200C\u200D\uFEFF]", "", normalized)
    normalized = re.sub(r"\s+", " ", normalized).strip()
    return normalized


# -----------------------------------------------------------------------------
# 4. Script & Language Detection Engine
# -----------------------------------------------------------------------------
def detect_language_and_script(text: str) -> LanguageInfo:
    """Robustly identifies language, script, code-mixing status, and canonical text."""
    normalized = normalize_unicode(text)
    if not normalized:
        return LanguageInfo(
            detected_language="unknown",
            language_confidence=0.0,
            detected_script="Unknown",
            is_code_mixed=False,
            normalized_text="",
            canonical_text="",
        )

    # 1. Script Counts
    kn_chars = len(KANNADA_RANGE.findall(normalized))
    hi_chars = len(DEVANAGARI_RANGE.findall(normalized))
    lat_chars = len(LATIN_RANGE.findall(normalized))
    total_alpha = kn_chars + hi_chars + lat_chars

    if total_alpha == 0:
        return LanguageInfo(
            detected_language="unknown",
            language_confidence=0.0,
            detected_script="Punctuation/Numeric",
            is_code_mixed=False,
            normalized_text=normalized,
            canonical_text=normalized,
        )

    kn_ratio = kn_chars / total_alpha
    hi_ratio = hi_chars / total_alpha
    lat_ratio = lat_chars / total_alpha

    detected_script = "Latin"
    is_code_mixed = False

    # Check for code-mixing between Indic script and Latin
    if kn_chars >= 4 and lat_chars >= 8:
        detected_lang = "kn-en"
        detected_script = "Mixed"
        is_code_mixed = True
        confidence = 0.95
    elif hi_chars >= 4 and lat_chars >= 8:
        detected_lang = "hi-en"
        detected_script = "Mixed"
        is_code_mixed = True
        confidence = 0.95
    elif kn_ratio >= 0.20:
        detected_lang = "kn"
        detected_script = "Kannada" if kn_ratio >= 0.75 else "Mixed"
        is_code_mixed = (lat_chars > 0)
        confidence = round(min(1.0, kn_ratio + 0.3), 2)
    elif hi_ratio >= 0.20:
        detected_lang = "hi"
        detected_script = "Devanagari" if hi_ratio >= 0.75 else "Mixed"
        is_code_mixed = (lat_chars > 0)
        confidence = round(min(1.0, hi_ratio + 0.3), 2)
    else:
        # 3. Pure Latin Script — Distinguish English vs Romanized Kanglish / Hinglish vs Code-mixed
        tokens = [t.lower() for t in re.findall(r"[a-zA-Z]+", normalized)]
        kn_hits = sum(1 for t in tokens if t in KANGLISH_MARKERS)
        hi_hits = sum(1 for t in tokens if t in HINGLISH_MARKERS)

        if kn_hits >= 1 and kn_hits >= hi_hits:
            is_mixed = (len(tokens) >= 8 and kn_hits <= len(tokens) * 0.45)
            detected_lang = "kn-en" if is_mixed else "kn-Latn"
            detected_script = "Latin"
            is_code_mixed = True
            confidence = round(min(1.0, 0.70 + (kn_hits * 0.05)), 2)
        elif hi_hits >= 1 and hi_hits > kn_hits:
            is_mixed = (len(tokens) >= 8 and hi_hits <= len(tokens) * 0.45)
            detected_lang = "hi-en" if is_mixed else "hi-Latn"
            detected_script = "Latin"
            is_code_mixed = True
            confidence = round(min(1.0, 0.70 + (hi_hits * 0.05)), 2)
        else:
            detected_lang = "en"
            detected_script = "Latin"
            is_code_mixed = False
            confidence = round(lat_ratio, 2)

    # 4. Build Canonical Aligned Representation for Retrieval
    canonical_tokens: List[str] = []
    text_lower = normalized.lower()
    clean_text = re.sub(r"[\u200B\u200C\u200D\uFEFF\-_]", " ", text_lower)
    clean_text = re.sub(r"\s+", " ", clean_text).strip()

    for indic_term, canonical_concepts in INDIC_TO_CANONICAL_LEGAL.items():
        term_clean = re.sub(r"[\u200B\u200C\u200D\uFEFF\-_]", " ", indic_term.lower()).strip()
        if term_clean in clean_text or indic_term in text_lower:
            canonical_tokens.extend(canonical_concepts)

    if canonical_tokens:
        canonical_text = f"{normalized} [CANONICAL: {' '.join(sorted(set(canonical_tokens)))}]"
    else:
        canonical_text = normalized

    return LanguageInfo(
        detected_language=detected_lang,
        language_confidence=confidence,
        detected_script=detected_script,
        is_code_mixed=is_code_mixed,
        normalized_text=normalized,
        canonical_text=canonical_text,
    )
