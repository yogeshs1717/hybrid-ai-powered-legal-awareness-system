export interface ValidationResult {
  relevance_classification: string;
  applicable_legal_elements: string[];
  applicability_conditions: string[];
  missing_facts: string[];
  exceptions: string[];
  clarification_question?: string | null;
  is_excluded: boolean;
  exclusion_reason?: string | null;
}

export const HISTORICAL_TRANSITION_NOTE =
  "Statutory Transition Notice: For offenses and transactions occurring prior to " +
  "July 1, 2024, the Indian Penal Code, 1860 (IPC) and Code of Criminal Procedure, " +
  "1973 (CrPC) apply pursuant to Article 20(1) of the Constitution of India and " +
  "Section 358 of Bharatiya Nagarik Suraksha Sanhita, 2023 (BNSS), rather than " +
  "Bharatiya Nyaya Sanhita, 2023 (BNS).";

export function detectHistoricalIncident(text: string): string | null {
  const lower = text.toLowerCase();
  if (/\b(19\d{2}|20[01]\d|202[0-3])\b/.test(lower)) {
    return HISTORICAL_TRANSITION_NOTE;
  }
  if (
    lower.includes("before july 2024") ||
    lower.includes("in 2016") ||
    lower.includes("in 2017") ||
    lower.includes("in 2021")
  ) {
    return HISTORICAL_TRANSITION_NOTE;
  }
  if (/\b(january|february|march|april|may|june)\s+2024\b/.test(lower)) {
    return HISTORICAL_TRANSITION_NOTE;
  }
  return null;
}

export function evaluateStatutoryProvision(
  scenarioText: string,
  _domainId: string,
  _issueId: string,
  actId: string,
  sectionId: string,
): ValidationResult {
  const sLower = scenarioText.toLowerCase();
  const act = actId.toLowerCase();
  const sec = String(sectionId).toLowerCase();

  // 1. BNS 2023 Section 318 / 319 (Cheating & Personation)
  if (act === "bns_2023" && (sec === "318" || sec === "319")) {
    const hasDeception = ["fraud", "scam", "cheat", "deceive", "fake", "phish", "impersonat", "tricked", "stolen", "induced", "unauthorized"].some((w) => sLower.includes(w));
    const hasDelivery = ["transferred", "paid", "sent", "debited", "withdrawn", "money", "rupees", "rs", "lakhs", "amount", "otp"].some((w) => sLower.includes(w));
    const hasCommercialBreachOnly = ["delayed delivery", "minor delay", "invoice delayed", "contract payment late by"].some((w) => sLower.includes(w));

    if (hasCommercialBreachOnly && !hasDeception) {
      return {
        relevance_classification: "NOT_APPLICABLE",
        applicable_legal_elements: [],
        applicability_conditions: [],
        missing_facts: ["Evidence of fraudulent intent at the time agreement was entered into"],
        exceptions: [],
        is_excluded: true,
        exclusion_reason: "Mere delayed performance or contractual breach without fraudulent inducement at inception is civil, not criminal (Hridaya Ranjan Prasad Verma v. State of Bihar).",
      };
    }

    if (hasDeception && hasDelivery) {
      return {
        relevance_classification: "DIRECTLY_APPLICABLE",
        applicable_legal_elements: [
          "Fraudulent or dishonest inducement by accused",
          "Deception practiced upon the victim",
          "Delivery of property or valuable security by victim",
        ],
        applicability_conditions: [
          "Accused possessed dishonest intention at the time of making the promise",
        ],
        missing_facts: [],
        exceptions: [
          "Ordinary contractual breach without inception dishonest intention does not constitute criminal cheating",
        ],
        is_excluded: false,
      };
    } else {
      return {
        relevance_classification: "CONDITIONALLY_APPLICABLE",
        applicable_legal_elements: ["Deception", "Dishonest inducement to deliver property"],
        applicability_conditions: [],
        missing_facts: ["Whether the person made false representations before money was transferred"],
        exceptions: [],
        clarification_question: "Did the other party make false promises or fake representations before you transferred the funds?",
        is_excluded: false,
      };
    }
  }

  // 2. BNS 2023 Section 308 / 351 (Extortion & Criminal Intimidation)
  if (act === "bns_2023" && ["308", "351", "352"].includes(sec)) {
    const hasFear = ["threat", "threatened", "blackmail", "extort", "fear", "arrest", "harm", "violence", "police custody", "video call"].some((w) => sLower.includes(w));
    const hasDemand = ["pay", "money", "demand", "ransom", "transfer", "extort"].some((w) => sLower.includes(w));
    if (hasFear && hasDemand) {
      return {
        relevance_classification: "DIRECTLY_APPLICABLE",
        applicable_legal_elements: [
          "Intentionally putting complainant in fear of injury/reputational harm",
          "Dishonestly inducing delivery of money under threat",
        ],
        applicability_conditions: ["Threat must be intentional and induce victim into parting with money"],
        missing_facts: [],
        exceptions: [],
        is_excluded: false,
      };
    } else if (hasFear) {
      return {
        relevance_classification: "DIRECTLY_APPLICABLE",
        applicable_legal_elements: ["Threat to cause injury to person or reputation"],
        applicability_conditions: ["Section 351 applies for criminal intimidation without extortion demand"],
        missing_facts: [],
        exceptions: [],
        is_excluded: false,
      };
    }
  }

  // 3. IT Act 2000 Section 66C & 66D
  if (act === "it_act_2000" && (sec === "66c" || sec === "66d")) {
    const hasComputer = ["online", "upi", "website", "link", "sms", "email", "phone", "app", "apk", "internet", "whatsapp", "telegram", "net banking", "qr", "otp"].some((w) => sLower.includes(w));
    const hasImpersonation = ["fake", "caller claimed", "impersonat", "bank manager", "police", "customs", "officer", "otp", "phish"].some((w) => sLower.includes(w));
    if (hasComputer && (hasImpersonation || sLower.includes("otp"))) {
      return {
        relevance_classification: "DIRECTLY_APPLICABLE",
        applicable_legal_elements: [
          "Use of communication device or computer resource",
          "Cheating by personating another person (S. 66D)",
          "Fraudulent use of password, OTP, or identity credential (S. 66C)",
        ],
        applicability_conditions: [],
        missing_facts: [],
        exceptions: [],
        is_excluded: false,
      };
    }
    return {
      relevance_classification: "CONDITIONALLY_APPLICABLE",
      applicable_legal_elements: ["Electronic device or computer resource involvement"],
      applicability_conditions: [],
      missing_facts: ["Whether communication occurred via computer or telecom network"],
      exceptions: [],
      is_excluded: false,
    };
  }

  // 4. Consumer Protection Act 2019
  if (act === "cpa_2019") {
    const isB2b = ["registered msme", "resale", "commercial purpose", "industrial supplier", "auto components", "wholesale", "corporate manufacturer", "raw materials"].some((w) => sLower.includes(w));
    const isPersonalLivelihood = sLower.includes("self-employment") || sLower.includes("personal livelihood");
    if (isB2b && !isPersonalLivelihood) {
      return {
        relevance_classification: "NOT_APPLICABLE",
        applicable_legal_elements: [],
        applicability_conditions: [],
        missing_facts: ["Whether goods were purchased exclusively for earning livelihood through self-employment"],
        exceptions: [],
        is_excluded: true,
        exclusion_reason: "Under Section 2(7) of Consumer Protection Act 2019, goods or services purchased for resale or commercial purpose are excluded from consumer forums (Lilavati Kirtilal Mehta Medical Trust).",
      };
    }

    if (sec === "2_10" || sec === "2_11") {
      return {
        relevance_classification: "SUPPORTING_PROVISION",
        applicable_legal_elements: [
          "Statutory definition of defect in goods (S. 2(10)) or deficiency in service (S. 2(11))",
        ],
        applicability_conditions: [],
        missing_facts: [],
        exceptions: [],
        is_excluded: false,
      };
    }
    if (sec === "35") {
      return {
        relevance_classification: "PROCEDURAL_PROVISION",
        applicable_legal_elements: ["Statutory right to institute complaint before District Consumer Commission"],
        applicability_conditions: [
          "Complainant must be a consumer under S. 2(7)",
          "Complaint filed within 2-year limitation period (S. 69)",
        ],
        missing_facts: [],
        exceptions: [],
        is_excluded: false,
      };
    }
    if (["84", "85", "86"].includes(sec)) {
      const hasInjuryDamage = ["injury", "hurt", "harm", "exploded", "fire", "burned", "death", "damage to property"].some((w) => sLower.includes(w));
      return {
        relevance_classification: hasInjuryDamage ? "DIRECTLY_APPLICABLE" : "CONDITIONALLY_APPLICABLE",
        applicable_legal_elements: ["Product liability action against manufacturer/seller for harm caused by defective product"],
        applicability_conditions: ["Harm or injury resulted directly from defect in product"],
        missing_facts: [],
        exceptions: [],
        is_excluded: false,
      };
    }
  }

  // 5. Motor Vehicles Act 1988
  if (act === "mv_act_1988") {
    const hasPoliceInstruction =
      ["police directed", "police instructed", "police diversion", "constable told me", "official diversion", "traffic diversion", "cop directed"].some((w) => sLower.includes(w)) ||
      ((sLower.includes("police") || sLower.includes("constable") || sLower.includes("cop")) &&
        ["directed", "instructed", "divert", "diversion", "told me", "told us", "signaled"].some((d) => sLower.includes(d)));

    if (sec === "184" && hasPoliceInstruction) {
      return {
        relevance_classification: "NOT_APPLICABLE",
        applicable_legal_elements: [],
        applicability_conditions: [],
        missing_facts: [],
        exceptions: ["Section 119(2) MV Act: Driver is required to obey directions given by a police officer in uniform."],
        is_excluded: true,
        exclusion_reason: "Following lawful instructions of a police officer in uniform during temporary diversion is a complete statutory defense under Section 119(2) of Motor Vehicles Act, 1988.",
      };
    }
    if (sec === "119" || sec === "119_2") {
      if (hasPoliceInstruction) {
        return {
          relevance_classification: "DIRECTLY_APPLICABLE",
          applicable_legal_elements: ["Duty to obey traffic signs subject to direction by police officer in uniform"],
          applicability_conditions: [],
          missing_facts: [],
          exceptions: [],
          is_excluded: false,
        };
      }
    }
    if (["194d", "194b", "185", "196"].includes(sec)) {
      return {
        relevance_classification: "DIRECTLY_APPLICABLE",
        applicable_legal_elements: ["Statutory fine and disqualification penalty"],
        applicability_conditions: [],
        missing_facts: [],
        exceptions: [],
        is_excluded: false,
      };
    }
    if (["129", "138", "146"].includes(sec)) {
      return {
        relevance_classification: "SUPPORTING_PROVISION",
        applicable_legal_elements: ["Substantive statutory safety mandate"],
        applicability_conditions: [],
        missing_facts: [],
        exceptions: [],
        is_excluded: false,
      };
    }
    if (["139_cmvr", "130", "206"].includes(sec)) {
      return {
        relevance_classification: "PROCEDURAL_PROVISION",
        applicable_legal_elements: ["Production and seizure procedure for driving license and registration certificate"],
        applicability_conditions: [],
        missing_facts: [],
        exceptions: [],
        is_excluded: false,
      };
    }
  }

  // 6. Workplace & Wage
  if (act === "payment_of_wages_act_1936" || act === "minimum_wages_act_1948") {
    if (sec === "15" || sec === "20") {
      return {
        relevance_classification: "DIRECTLY_APPLICABLE",
        applicable_legal_elements: [
          "Statutory claim for withheld wages or unauthorized deductions before Authority",
        ],
        applicability_conditions: ["Claim filed within 12 months (or reasonable cause shown)"],
        missing_facts: [],
        exceptions: [],
        is_excluded: false,
      };
    }
    if (["5", "7", "12"].includes(sec)) {
      return {
        relevance_classification: "SUPPORTING_PROVISION",
        applicable_legal_elements: ["Statutory wage payment timeline and permissible deduction rules"],
        applicability_conditions: [],
        missing_facts: [],
        exceptions: [],
        is_excluded: false,
      };
    }
  }

  // 7. Contract Act 1872: Section 27
  if (act === "contract_act_1872" && sec === "27") {
    const hasNonCompete = ["non-compete", "non compete", "liquidated damages", "leaving job", "competitor", "restraint of trade"].some((w) => sLower.includes(w));
    if (hasNonCompete) {
      return {
        relevance_classification: "DIRECTLY_APPLICABLE",
        applicable_legal_elements: [
          "Agreement in restraint of lawful profession, trade, or business is void ab initio",
          "Post-employment non-compete covenants are completely unenforceable in India (Percept D'Mark v. Zaheer Khan)",
        ],
        applicability_conditions: [],
        missing_facts: [],
        exceptions: ["Sale of goodwill of a business (sole statutory exception)"],
        is_excluded: false,
      };
    }
  }

  // 8. NI Act 1881: Section 138
  if (act === "ni_act_1881" && sec === "138") {
    const hasCheque = sLower.includes("cheque") || sLower.includes("check");
    const hasBounce = ["bounced", "dishonoured", "insufficient funds", "returned unpaid"].some((w) => sLower.includes(w));
    if (hasCheque && hasBounce) {
      return {
        relevance_classification: "DIRECTLY_APPLICABLE",
        applicable_legal_elements: [
          "Cheque drawn for discharge of legally enforceable debt or liability",
          "Dishonour by bank for insufficiency of funds or exceeds arrangement",
        ],
        applicability_conditions: [
          "Cheque presented within 3 months of date of issuance",
          "Statutory demand notice sent in writing within 30 days of receipt of return memo (S. 142)",
          "Drawer failed to pay within 15 days of receipt of notice",
        ],
        missing_facts: ["Whether written demand notice was served within 30 days of the bank return memo"],
        exceptions: [],
        is_excluded: false,
      };
    }
  }

  return {
    relevance_classification: "DIRECTLY_APPLICABLE",
    applicable_legal_elements: ["Statutory compliance with relevant legal rule"],
    applicability_conditions: [],
    missing_facts: [],
    exceptions: [],
    is_excluded: false,
  };
}
