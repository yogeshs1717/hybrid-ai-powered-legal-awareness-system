import type { IssueDetectionResult } from "./issueDetector.ts";

export const FALLBACK_MESSAGE =
  "We could not identify a valid legal scenario or dispute from your description. " +
  "Please enter a specific legal situation (such as cyber fraud, unauthorized debits, " +
  "defective products, consumer complaints, traffic challans, unpaid salary, or breach of contract) " +
  "with clear details about what happened so we can identify the applicable laws and action steps.";

const DOMAIN_SPECIFIC_KEYWORDS: Record<string, Set<string>> = {
  cyber_fraud: new Set([
    "bank", "account", "money", "upi", "otp", "pin", "debit", "debited", "credit", "card",
    "transfer", "transferred", "wallet", "scam", "scammer", "fraud", "fraudster", "hacked",
    "hacking", "phishing", "apk", "link", "malware", "caller", "ransom", "telegram", "investment",
    "crypto", "loan", "impersonat", "impersonation", "blackmail", "blackmailed", "extortion",
    "profile", "transaction", "withdrawn", "withdrawal", "stolen", "sim", "kyc", "biometric",
    "aadhaar", "pan", "identity", "cyber", "password", "app", "online", "device", "remotely",
    "unauthorized", "unauthorised", "digital", "arrest", "customs", "cbi", "fedex", "courier",
    "parcel", "fastag", "aeps", "clone", "cloned", "voice", "emergency", "wedding", "reward",
    "points", "redeem", "victim", "cheated", "trafficking", "stalkerware", "spyware", "nobroker",
    "rental", "pg", "hostel", "listing", "accommodation", "duped", "fake listing",
  ]),
  consumer_issues: new Set([
    "buy", "bought", "purchase", "purchased", "product", "item", "order", "ordered", "shop",
    "store", "seller", "amazon", "flipkart", "delivery", "delivered", "courier", "defective",
    "defect", "damaged", "broken", "refund", "refunded", "replacement", "replaced", "return",
    "returned", "warranty", "guarantee", "bill", "billing", "receipt", "invoice", "charged",
    "charge", "overcharged", "mrp", "food", "restaurant", "meal", "expired", "spurious",
    "fake", "counterfeit", "cinema", "airline", "flight", "cancelled", "cancellation", "ticket",
    "service", "technician", "goods", "dealer", "dealership", "e-commerce", "ecommerce",
    "appliance", "repair", "refrigerator", "phone", "laptop", "television", "tv", "washing",
    "coaching", "tuition", "fee", "fees", "institute", "admission", "display", "screen",
    "adulterated", "contamination", "poisoning", "boarding", "delay", "builder", "flat",
    "possession", "apartment", "real estate", "hospital", "medical", "doctor", "negligence",
    "dark pattern", "drip", "hidden charge", "service charge", "dishonored", "tpa",
    "repudiation", "repudiated", "pre-existing", "cashless", "airsewa", "passenger",
    "baggage", "voucher", "dgca", "insurance", "claim", "telecom", "operator", "prepaid",
    "postpaid", "connection", "broadband", "fiber", "fibre", "outage", "streaming", "ott",
    "subscription", "auto-debit", "geyser", "microwave", "oven", "odometer", "tampered",
    "second-hand", "used car", "exploded", "wiring", "burns",
  ]),
  traffic_enforcement: new Set([
    "traffic", "challan", "challans", "echallan", "fine", "fined", "fines", "fining", "penalty",
    "penalties", "penalized", "rto", "license", "licence", "dl", "rc", "vehicle", "car", "bike",
    "motorcycle", "scooter", "helmet", "signal", "red light", "amber", "camera", "radar",
    "speed", "speeding", "overspeeding", "parking", "towed", "towing", "impound", "impounded",
    "seized", "seizure", "drink", "drunk", "breathalyzer", "alcohol", "puc", "pucc", "pollution",
    "hsrp", "number plate", "plate", "tint", "tinted", "mparivahan", "digilocker", "seatbelt",
    "cop", "constable", "officer", "memo", "ambulance", "emergency vehicle", "insurance",
    "uninsured", "policy", "vahan", "exhaust", "silencer", "overloading", "weighbridge",
    "permit", "transport", "confiscate", "confiscated", "key", "keys", "snatched",
    "diversion", "diversions", "barricade", "barricades", "metro", "construction",
    "opposite", "wrong-side", "wrong side", "solatium", "mact", "accident", "crash",
    "collision", "hit-and-run", "hit and run", "runaway", "pedestrian", "rash", "triple",
    "pillion", "passengers", "two-wheeler", "rider", "adult",
    "bribe", "bribes", "bribery", "bribing", "chai", "paani", "gratification", "extortion", "corruption", "cash",
  ]),
  workplace_wage: new Set([
    "salary", "salaries", "wage", "wages", "pay", "paid", "unpaid", "employer", "employee",
    "company", "boss", "office", "job", "work", "worked", "working", "hours", "shift",
    "overtime", "deduction", "deducted", "deductions", "pf", "provident", "epf", "epfo",
    "uan", "gratuity", "bonus", "notice", "notice period", "fired", "terminate", "terminated",
    "termination", "resign", "resigned", "resignation", "settlement", "clearance", "leave",
    "maternity", "pregnancy", "pregnant", "contractor", "worker", "allowance", "staff",
    "severance", "employment", "reminders", "payslip", "payslips", "muster", "arrears",
    "withheld", "withholding", "intern", "internship", "stipend", "trainee", "bond",
    "certificate", "relieving", "experience letter", "bench", "layoff", "retrenchment",
    "posh", "harassment", "sexual", "vulgar", "lewd", "committee", "clawback", "basic pay",
    "remittance", "non-deposit",
  ]),
  contractual_disputes: new Set([
    "contract", "contracts", "contractual", "agreement", "agreements", "agreed", "advance",
    "deposit", "security deposit", "tenant", "landlord", "rent", "rented", "lease", "leased",
    "deed", "sign", "signed", "signing", "breach", "breached", "default", "defaulted",
    "defaulter", "supplier", "vendor", "client", "buyer", "msme", "payment", "unpaid", "pending",
    "outstanding", "commercial", "wholesale", "supply", "builder", "possession", "flat", "property",
    "premises", "partnership", "terms", "abandoned", "abandoning", "renovation", "interior",
    "token", "invoice", "freelance", "freelancer", "non-compete", "nda", "duress", "coercion",
    "misrepresentation", "indemnity", "forfeited", "forfeiture", "bailment", "valet",
    "substituted performance", "specific performance", "injunction", "deliverables", "materials",
    "cheque", "cheques", "bounced", "bounce", "dishonoured", "dishonor", "dishonour",
    "memo", "funds insufficient", "insufficient funds", "vacating", "vacated", "painting",
    "wear and tear", "eviction", "milestone", "extension", "franchise", "franchisee",
    "franchisor", "partner", "stop payment", "stop-payment", "waived", "waiver", "sale deed",
    "conveyance",
  ]),
};

const ALL_LEGAL_KEYWORDS = new Set<string>([
  ...Object.values(DOMAIN_SPECIFIC_KEYWORDS).flatMap((s) => [...s]),
  "cheat", "cheated", "cheating", "illegal", "unlawful", "violate", "violated", "violation",
  "complain", "complaint", "dispute", "disputed", "refused", "refusal", "harassment",
  "compensation", "damages", "sue", "court", "unauthorized", "unauthorised", "withheld",
  "withholding", "harass", "extort", "extortion", "threaten", "threatened", "stole", "stolen",
  "theft", "loss", "police", "bribe", "investigate", "law", "rights", "legal", "notice",
  "reminders", "recovery", "fraud", "scam", "penalty", "due", "dues",
]);

const LEGAL_ROOT_STEMS = [
  "fine", "penalt", "challan", "insur", "polic", "vehicl", "licen", "wage", "salar",
  "deduct", "pay", "fraud", "scam", "cheat", "theft", "stolen", "breach", "contract",
  "agree", "refund", "defect", "terminat", "resign", "withheld", "deposit", "landlord",
  "tenant", "employ", "overtime", "gratuity", "provident", "matern", "extort", "blackmail",
  "hacked", "phish", "deliver", "purchas", "order", "warant", "guarant", "towed", "seiz",
  "bounc", "chequ", "divers", "accid", "posh", "harass", "mact", "claim", "brib", "corrupt",
];

const CASUAL_PREFIXES = [
  /^(hi|hello|hey|good morning|good evening|good afternoon)\b/,
  /^(how are you|what are you doing|tell me a joke|write a poem|sing a song)\b/,
  /^(what is the capital|recipe for|how to cook|weather in|how do i learn)\b/,
  /^(my favorite|i like|i love watching|i need a recipe|can you)\b/,
];

export interface ScenarioEvaluation {
  is_valid: boolean;
  fallback_message: string | null;
  effective_issue: IssueDetectionResult | null;
}

export function evaluateScenario(
  scenarioText: string,
  domainPrediction: { domain_id: string; confidence: number },
  issueDetection: IssueDetectionResult | null,
): ScenarioEvaluation {
  const textLower = scenarioText.toLowerCase().trim();
  const tokens = new Set(textLower.match(/[a-z]{3,}/g) || []);
  const stemmedMatches = [...tokens].filter((t) =>
    LEGAL_ROOT_STEMS.some((s) => t.startsWith(s)),
  );
  const matchedLegal = new Set([
    ...[...tokens].filter((t) => ALL_LEGAL_KEYWORDS.has(t)),
    ...stemmedMatches,
  ]);

  const sim = issueDetection ? issueDetection.similarity_score : 0;
  const signals = issueDetection ? issueDetection.scenario_signals : [];

  let isSpuriousIssue = false;
  if (issueDetection !== null && sim < 0.25 && signals.length <= 1) {
    if (signals.length === 0 || !signals.some((s) => ALL_LEGAL_KEYWORDS.has(s))) {
      isSpuriousIssue = true;
    }
  }

  const effectiveIssue = isSpuriousIssue ? null : issueDetection;
  const effectiveSim = effectiveIssue ? effectiveIssue.similarity_score : 0;

  if (CASUAL_PREFIXES.some((re) => re.test(textLower)) && matchedLegal.size < 2) {
    return { is_valid: false, fallback_message: FALLBACK_MESSAGE, effective_issue: effectiveIssue };
  }

  if (matchedLegal.size === 0) {
    return { is_valid: false, fallback_message: FALLBACK_MESSAGE, effective_issue: effectiveIssue };
  }

  if (effectiveIssue === null) {
    const domKeywords = DOMAIN_SPECIFIC_KEYWORDS[domainPrediction.domain_id] || new Set<string>();
    const hasDomSignal = [...tokens].some((t) => domKeywords.has(t));
    if (!hasDomSignal) {
      return { is_valid: false, fallback_message: FALLBACK_MESSAGE, effective_issue: effectiveIssue };
    }
    if (domainPrediction.confidence < 0.42 && matchedLegal.size < 2) {
      return { is_valid: false, fallback_message: FALLBACK_MESSAGE, effective_issue: effectiveIssue };
    }
  }

  if (domainPrediction.confidence < 0.40 && effectiveSim < 0.22 && matchedLegal.size < 2) {
    return { is_valid: false, fallback_message: FALLBACK_MESSAGE, effective_issue: effectiveIssue };
  }

  return { is_valid: true, fallback_message: null, effective_issue: effectiveIssue };
}
