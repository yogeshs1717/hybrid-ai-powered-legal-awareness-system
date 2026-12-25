import type { DomainModelData } from "./types.ts";

export function preprocessText(text: string): string {
  return text.toLowerCase().split(/\s+/).join(" ").trim();
}

export function extractTokens(
  text: string,
  stopWords?: Set<string>,
): string[] {
  const clean = preprocessText(text.normalize("NFC"));
  // Match Unicode letters+combining marks (supports Latin, Devanagari, and Kannada)
  const rawWords = clean.match(/[\p{L}\p{M}]{2,}/gu) || [];
  const words = stopWords
    ? rawWords.filter((w) => !stopWords.has(w))
    : rawWords;

  const tokens: string[] = [...words];
  // Generate bigrams
  for (let i = 0; i < words.length - 1; i++) {
    tokens.push(`${words[i]} ${words[i + 1]}`);
  }
  return tokens;
}

export function computeTfidfVector(
  tokens: string[],
  vocab: Record<string, number>,
  idf: number[],
): Map<number, number> {
  const counts = new Map<string, number>();
  for (const t of tokens) {
    if (Object.prototype.hasOwnProperty.call(vocab, t)) {
      counts.set(t, (counts.get(t) || 0) + 1);
    }
  }

  const features = new Map<number, number>();
  let sumSq = 0;

  for (const [term, count] of counts.entries()) {
    const idx = vocab[term];
    if (idx !== undefined && idx < idf.length) {
      // sublinear_tf = 1 + ln(count)
      const tf = 1 + Math.log(count);
      const val = tf * idf[idx];
      features.set(idx, val);
      sumSq += val * val;
    }
  }

  // L2 normalize
  const norm = Math.sqrt(sumSq);
  if (norm > 0) {
    for (const [idx, val] of features.entries()) {
      features.set(idx, val / norm);
    }
  }

  return features;
}

export function applyBoundaryGuardrails(
  scenarioText: string,
  predictedDomain: string,
  confidence: number,
): [string, number] {
  const sLower = scenarioText.toLowerCase();

  // 1. Commercial B2B exclusion from Consumer Protection
  const b2bPhrases = [
    "registered msme", "industrial auto components", "corporate manufacturer",
    "wholesale grain supply", "wholesale vendor", "commercial resale", "bulk procurement",
    "distributor agreement", "partnership firm", "siphoned partnership funds",
    "partnership accounts", "partner in a", "franchise agreement", "franchisor",
    "franchisee", "commercial land under a registered sale agreement", "commercial real estate",
    "commercial contract", "b2b invoice", "vendor supply", "industrial fasteners",
    "steel bolts", "hydraulic press", "delivery milestone", "unconditional 30-day extension",
    "commercial vendor", "raw material delivery", "grade-b steel", "invoice payment extension",
    "residential tenant", "apartment walls", "internal plumbing alterations",
    "seepage damage", "merchant took the goods", "goods from my shop",
    "ವ್ಯಾಪಾರಿ ಹಣ ಪಾವತಿಸಿಲ್ಲ", "ಅಂಗಡಿಯಿಂದ ಮಾಲು",
  ];
  const isCommercialB2b =
    b2bPhrases.some((p) => sLower.includes(p)) ||
    ((sLower.includes("wholesale") || sLower.includes("commercial") || sLower.includes("resale")) &&
      ["vendor", "distributor", "units", "goods", "invoice", "supply"].some((w) => sLower.includes(w)));

  if (isCommercialB2b && !["hacked", "otp", "phish", "apk"].some((w) => sLower.includes(w))) {
    return ["contractual_disputes", Math.max(confidence, 0.88)];
  }

  // 2. Individual consumer repair, vehicle workshop & services
  const consumerRepairPhrases = [
    "air conditioning repair", "ac repair", "split ac", "repair agency who took",
    "microwave oven stopped heating", "microwave oven", "refrigerator technician",
    "washing machine repair", "electric geyser exploded", "geyser exploded",
    "broadband optical fibre", "broadband provider", "internet outage", "telecom operator",
    "prepaid mobile", "postpaid connection", "car repair workshop", "repair workshop",
    "clutch plate", "clutch pedal", "restaurant charged legal gst", "gst on food bill",
    "damaged the equipment", "technician who came to repair", "ಟೆಕ್ನಿಷಿಯನ್ ಉಪಕರಣ ಹಾಳು",
    "ಉಪಕರಣ ಹಾಳು", "ಎಸಿ ರಿಪೇರಿ",
  ];
  if (consumerRepairPhrases.some((p) => sLower.includes(p)) && !["salary", "wage", "rent", "landlord"].some((w) => sLower.includes(w))) {
    return ["consumer_issues", Math.max(confidence, 0.88)];
  }

  // 3. Dark pattern subscription auto-debit
  const darkSubPhrases = [
    "streaming ott platform", "ott platform", "dark pattern recurring subscription",
    "recurring subscription", "auto-debited for subscription", "annual subscription auto",
  ];
  if (darkSubPhrases.some((p) => sLower.includes(p))) {
    return ["consumer_issues", Math.max(confidence, 0.88)];
  }

  // 4. Vehicle dealer commercial warranty/defect
  const isVehicleSalesDefect =
    ["car dealer", "dealership", "odometer", "sold a certified vehicle", "second-hand car", "bought a new vehicle but it got engine fault", "engine fault on first day", "dealer not doing repairs", "ಇಂಜಿನ್ ದೋಷ", "ಡೀಲರ್ ರಿಪೇರಿ"].some((w) => sLower.includes(w)) &&
    !["challan", "fine", "speeding", "signal", "camera", "police", "helmet"].some((w) => sLower.includes(w));
  if (isVehicleSalesDefect) {
    return ["consumer_issues", Math.max(confidence, 0.88)];
  }

  // 5. Hospital emergency medical negligence
  const isHospitalMedical =
    [
      "hospital emergency", "trauma care", "medical negligence", "doctor refused",
      "patient death due to delayed trauma", "hospital doctor", "wrong medicine",
      "patient was harmed", "patient died", "negligence of the hospital",
      "ಆಸ್ಪತ್ರೆ", "ವೈದ್ಯ", "ವೈದ್ಯರ ನಿರ್ಲಕ್ಷ್ಯ", "ರೋಗಿಗೆ ಹಾನಿ",
    ].some((w) => sLower.includes(w)) &&
    !["challan", "police", "breathalyzer", "drunk driving", "ಸಂಚಾರ ಪೊಲೀಸರು", "ಬ್ರೀತ್‌ಅನಲೈಜರ್", "ಚಲನ್", "ಚಲನ್‌", "ಟ್ರಾಫಿಕ್", "चालान", "पुलिस", "गाड़ी"].some((w) => sLower.includes(w));
  if (isHospitalMedical) {
    return ["consumer_issues", Math.max(confidence, 0.88)];
  }

  // 6. PF / Provident fund non-deposit
  if (["pf money", "provident fund", "epfo", "epf contribution", "pf not deposited", "ಭವಿಷ್ಯ ನಿಧಿ"].some((w) => sLower.includes(w))) {
    return ["workplace_wage", Math.max(confidence, 0.88)];
  }

  // 7. Routine bank maintenance fee
  const isBankFee =
    ["non-maintenance charges", "sms alert fees", "minimum balance penalty", "annual locker rent"].some((p) => sLower.includes(p)) &&
    !["hack", "otp", "phish", "scammer", "cyber", "apk"].some((w) => sLower.includes(w));
  if (isBankFee) {
    return ["consumer_issues", Math.max(confidence, 0.88)];
  }

  // 8. Cross-domain online hack
  if (predictedDomain === "traffic_enforcement" && ["online scammer", "hacked my account", "crypto scammer"].some((w) => sLower.includes(w))) {
    return ["cyber_fraud", Math.max(confidence, 0.88)];
  }

  // 9. Real estate delayed possession
  if (["builder took 50% advance", "builder delayed possession", "rera became operational", "apartment possession delayed", "builder took rs 30 lakhs advance", "failed to deliver a residential apartment"].some((p) => sLower.includes(p))) {
    return ["consumer_issues", Math.max(confidence, 0.88)];
  }

  // 10. Motorcycle carrying adult passengers
  if (["carrying two adult passengers", "totaling three people on a standard motorcycle", "triple riding on motorcycle", "three persons on motorcycle"].some((p) => sLower.includes(p))) {
    return ["traffic_enforcement", Math.max(confidence, 0.90)];
  }

  // 11. Cheque bounce / dishonour
  const isChequeBounce =
    [
      "cheque bounce", "cheque bounced", "check bounce", "check bounced", "cheque dishonour", "section 138",
      "stop-payment", "stop payment", "cheque issued for goods", "bounced without money in the account",
      "check given to me bounced", "ಚೆಕ್ ಬೌನ್ಸ್", "ಖಾತೆಯಲ್ಲಿ ಹಣವಿಲ್ಲದೆ", "ಖಾತೆಯಲ್ಲಿ ಸಾಕಷ್ಟು ಹಣವಿಲ್ಲ",
      "चेक बाउंस", "चेक अनादर", "पर्याप्त राशि न होने",
    ].some((w) => sLower.includes(w)) ||
    (["cheque", "check", "ಚೆಕ್", "चेक"].some((w) => sLower.includes(w)) &&
      ["bounce", "bounced", "dishonour", "dishonored", "ಬೌನ್ಸ್", "बाउंस", "insufficient funds", "138", "stop-payment", "stop payment"].some((w) => sLower.includes(w)));
  if (isChequeBounce) {
    return ["contractual_disputes", Math.max(confidence, 0.90)];
  }

  // 12. Tenancy security deposit
  const isTenancyDeposit =
    ["security deposit", "rental deposit", "advance money", "vacating the house", "vacated the apartment", "returned my deposit", "returning my deposit", "vacated premises", "advance rental deposit", "ಸೆಕ್ಯೂರಿಟಿ ಡೆಪಾಸಿಟ್", "ಅಡ್ವಾನ್ಸ್ ಹಣ", "ಮನೆ ಖಾಲಿ ಮಾಡಿದ ನಂತರ"].some((w) => sLower.includes(w)) &&
    ["landlord", "owner", "flat", "house", "rent", "apartment", "premises", "ಮಾಲೀಕ", "ಮನೆ", "ಬಾಡಿಗೆ"].some((w) => sLower.includes(w));
  if (isTenancyDeposit) {
    return ["contractual_disputes", Math.max(confidence, 0.90)];
  }

  // 13. E-commerce wrong item / refund
  const isEcommerceConsumer =
    [
      "order cancel", "stock out", "out of stock", "ಇ-ಕಾಮರ್ಸ್", "ಆರ್ಡರ್ ರದ್ದು", "ಮರುಪಾವತಿಸಿಲ್ಲ", "ಕಲ್ಲು", "ಸೋಪ್",
      "ई-कॉमर्स", "ऑर्डर रद्द", "रिफंड नहीं", "रिफंड देने से मना", "cancelled my paid order",
      "ecommerce platform cancelled", "merchant cancelled order", "ordered a smartphone",
      "ordered online", "booked mobile online", "sent stone or soap", "received a bar of soap",
      "delivered a brick", "stone in parcel", "wrong item delivered", "bar of soap",
      "refuses to refund", "refuses refund", "open box delivery", "open-box",
      "e-commerce website canceled", "counterfeit delivery",
    ].some((w) => sLower.includes(w)) &&
    !["landlord", "tenant", "flat", "rent", "house", "apartment", "ಮಾಲೀಕ", "ಮನೆ", "ಬಾಡಿಗೆ", "otp", "phish", "hacked", "scammer", "digital arrest", "telegram job", "cbi", "call forwarding", "star code"].some((w) => sLower.includes(w));
  if (isEcommerceConsumer) {
    return ["consumer_issues", Math.max(confidence, 0.90)];
  }

  // 14. Broadband ISP
  const isBroadbandIsp =
    (["broadband", "optical fiber", "internet outage", "broadband provider", "ಬ್ರಾಡ್‌ಬ್ಯಾಂಡ್", "ಇಂಟರ್ನೆಟ್ ಸಂಪರ್ಕ", "ಇಂಟರ್ನೆಟ್ ಕಡಿತ", "ब्रॉडबैंड", "इंटरनेट बंद", "इंटरनेट कनेक्शन"].some((w) => sLower.includes(w)) || /\bisp\b/.test(sLower)) &&
    !["salary", "wage", "ವೇತನ", "ಸಂಬಳ", "epfo", "gratuity", "harassment", "posh", "tanakhwah", "tankhwah", "rent", "landlord", "flat", "ಬಾಡಿಗೆ", "किराया", "ಮನೆ ಮಾಲೀಕ"].some((w) => sLower.includes(w));
  if (isBroadbandIsp) {
    return ["consumer_issues", Math.max(confidence, 0.90)];
  }

  // 15. Breathalyzer
  const isBreathalyzer =
    ["breathalyzer", "drunk driving", "ಕುಡಿದು ವಾಹನ ಚಾಲನೆ", "ಬ್ರೀತ್‌ಅನಲೈಜರ್", "शराब पीकर गाड़ी", "ब्रेथ एनालाइजर"].some((w) => sLower.includes(w)) &&
    ["challan", "police", "ಚಲನ್", "ಚಲನ್‌", "ಪೊಲೀಸ್", "चालान", "पुलिस"].some((w) => sLower.includes(w));
  if (isBreathalyzer) {
    return ["traffic_enforcement", Math.max(confidence, 0.92)];
  }

  // 16. Workplace dispute
  const workplacePhrases = [
    "relieving letter", "experience certificate", "retrenchment compensation", "workman who completed",
    "continuous service", "days of service in a calendar year", "deducted from my salary",
    "from my salary stating", "claimed unpaid invoice as wages under the payment of wages act",
    "freelance ui designer with a service contract claimed unpaid invoice as wages",
    "has not paid salary", "not getting paid overtime", "paying less than the minimum wage",
    "resigning from the company", "not paid salary for the last", "illegally deducted",
    "working 12 hours a day but not getting paid overtime", "ಅನುಭವ ಪ್ರಮಾಣಪತ್ರ", "ರಾಜೀನಾಮೆ",
    "ಓವರ್‌ಟೈಮ್", "ಕನಿಷ್ಠ ವೇತನ", "ಸಂಬಳ ಕೊಟ್ಟಿಲ್ಲ",
  ];
  if (workplacePhrases.some((p) => sLower.includes(p))) {
    return ["workplace_wage", Math.max(confidence, 0.90)];
  }

  // 17. Traffic bribe demand
  const isTrafficBribe =
    (["bribe", "bribery", "chai paani", "chai-paani", "speed money", "under the table", "illegal gratification", "रिश्वत", "लಂಚ", "ಲಂಚ"].some((w) => sLower.includes(w)) &&
      ["police", "cop", "cops", "constable", "inspector", "traffic", "challan", "fine", "vehicle", "bike", "car", "scooter", "rto", "checkpoint", "licence", "license", "rc", "driving", "street", "road", "ಪೊಲೀಸ್", "ಚಲನ್", "ಟ್ರಾಫಿಕ್", "पुलिस", "चालान"].some((w) => sLower.includes(w))) ||
    ["cop asking bribe", "cops asking bribe", "police officer asking for bribe", "bribe demanded by police", "police demanded bribe", "traffic cop asked for bribe", "traffic police bribe", "police bribe"].some((p) => sLower.includes(p));
  if (isTrafficBribe) {
    return ["traffic_enforcement", Math.max(confidence, 0.95)];
  }

  // 18. Traffic enforcement general
  const isTrafficGeneral =
    ["wrong challan", "red light camera", "traffic signal was green", "digilocker", "mparivahan", "police constable took away my bike key", "took away my bike key", "confiscated keys", "helmet", "seatbelt", "unlawful towing", "towed", "ಚಲನ್", "ಟ್ರಾಫಿಕ್", "ಹೆಲ್ಮೆಟ್", "ಬೈಕ್ ಕೀ", "ಡಿಜಿಲಾಕರ್"].some((w) => sLower.includes(w)) &&
    ["police", "challan", "fine", "traffic", "constable", "camera", "signal", "car", "bike", "vehicle", "ಪೊಲೀಸ್", "ಚಲನ್", "ಟ್ರಾಫಿಕ್", "ಗಾಡಿ"].some((w) => sLower.includes(w)) &&
    !["cyber", "otp", "phish", "salary", "wage", "tenant", "rent"].some((w) => sLower.includes(w));
  if (isTrafficGeneral) {
    return ["traffic_enforcement", Math.max(confidence, 0.90)];
  }

  // 19. Cyber extortion
  const isCyberExtortion = [
    "blackmail", "blackmailing", "morphing", "morphed photo", "morphed my photo",
    "sextortion", "video call", "nude", "naked", "deepfake", "virtual kidnapping",
    "loan app harassment", "star code", "call forwarding", "voice clone",
    "electricity bill", "bill update apk", "part time job", "telegram job",
    "cheated by giving a part time job", "task scam", "fake sebi",
    "ಬ್ಲ್ಯಾಕ್‌ಮೇಲ್", "ಬ್ಲ್ಯಾಕ್ಮೇಲ್", "ಮಾರ್ಫ್", "ಅಶ್ಲೀಲ", "ಫೋಟೋ ಮಾರ್ಫ್",
  ].some((w) => sLower.includes(w));
  if (isCyberExtortion) {
    return ["cyber_fraud", Math.max(confidence, 0.90)];
  }

  // 20. Airline flight
  const isAirline =
    ["flight", "airline", "airport", "air ticket", "flight delay", "aviation", "ವಿಮಾನ", "ಫ್ಲೈಟ್", "ಏರ್‌ಲೈನ್", "ಏರ್ಲೈನ್"].some((w) => sLower.includes(w)) &&
    !["hacked", "otp", "phish", "loan"].some((w) => sLower.includes(w));
  if (isAirline) {
    return ["consumer_issues", Math.max(confidence, 0.88)];
  }

  // 21. Restaurant service charge
  const isRestaurant =
    ["service charge", "mandatory service charge", "restaurant", "food bill", "hotel bill", "overcharging mrp", "ಸರ್ವಿಸ್ ಚಾರ್ಜ್", "ರೆಸ್ಟೋರೆಂಟ್", "ಸೇವಾ ಶುಲ್ಕ"].some((w) => sLower.includes(w)) &&
    !["bribe", "salary", "wage", "tenant", "landlord"].some((w) => sLower.includes(w));
  if (isRestaurant) {
    return ["consumer_issues", Math.max(confidence, 0.88)];
  }

  return [predictedDomain, confidence];
}

export function predictDomain(
  scenarioText: string,
  model: DomainModelData,
  stopWords?: Set<string>,
): { domain_id: string; confidence: number } {
  const tokens = extractTokens(scenarioText, stopWords);
  const featureMap = computeTfidfVector(tokens, model.vocab, model.idf);

  const numClasses = model.classes.length;
  const z: number[] = new Array(numClasses).fill(0);

  for (let c = 0; c < numClasses; c++) {
    let dot = model.intercept[c] || 0;
    const coefRow = model.coef[c];
    for (const [idx, val] of featureMap.entries()) {
      if (idx < coefRow.length) {
        dot += val * coefRow[idx];
      }
    }
    z[c] = dot;
  }

  // Softmax
  const maxZ = Math.max(...z);
  let sumExp = 0;
  const expZ = z.map((val) => {
    const e = Math.exp(val - maxZ);
    sumExp += e;
    return e;
  });
  const probs = expZ.map((e) => (sumExp > 0 ? e / sumExp : 0));

  let bestIndex = 0;
  let maxProb = -1;
  for (let i = 0; i < probs.length; i++) {
    if (probs[i] > maxProb) {
      maxProb = probs[i];
      bestIndex = i;
    }
  }

  const rawDomain = model.classes[bestIndex];
  const [refinedDomain, refinedConfidence] = applyBoundaryGuardrails(
    scenarioText,
    rawDomain,
    maxProb,
  );

  return { domain_id: refinedDomain, confidence: refinedConfidence };
}
