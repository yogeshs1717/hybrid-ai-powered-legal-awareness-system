import type { IssueModelData } from "./types.ts";
import { extractTokens, computeTfidfVector } from "./classifier.ts";

const SIGNAL_NOISE = new Set(
  "the a an and or but is was are were am be been i me my we our you your he she it they them this that these those to of in on at for with from by as not no did do does have has had will would can could should".split(" ")
);
const MAX_SIGNALS = 5;

export interface IssueDetectionResult {
  issue_id: string;
  display_name: string;
  similarity_score: number;
  issue_match_reason: string;
  scenario_signals: string[];
}

export function detectIssue(
  scenarioText: string,
  domainId: string,
  model: IssueModelData,
  issuesKB: Record<string, any>,
  stopWords?: Set<string>,
  minThreshold: number = 0.10,
): IssueDetectionResult | null {
  const candidateRows: number[] = [];
  for (let r = 0; r < model.corpus_issue_ids.length; r++) {
    const iid = model.corpus_issue_ids[r];
    const issueObj = issuesKB[iid];
    if (issueObj && issueObj.domain_id === domainId) {
      candidateRows.push(r);
    }
  }

  if (candidateRows.length === 0) {
    return null;
  }

  const tokens = extractTokens(scenarioText, stopWords);
  const scenarioVector = computeTfidfVector(tokens, model.vocab, model.idf);

  // Compute similarities for candidate rows
  const similarities: number[] = new Array(candidateRows.length).fill(0);
  for (let i = 0; i < candidateRows.length; i++) {
    const rowIdx = candidateRows[i];
    const rowData = model.rows[rowIdx];
    let dot = 0;
    for (let j = 0; j < rowData.length; j++) {
      const col = rowData[j][0];
      const val = rowData[j][1];
      const scVal = scenarioVector.get(col);
      if (scVal !== undefined) {
        dot += scVal * val;
      }
    }
    similarities[i] = dot;
  }

  // Rerank candidates
  const [bestRow, bestScore, bestIssueId] = rerankCandidates(
    scenarioText,
    domainId,
    candidateRows,
    similarities,
    model.corpus_issue_ids,
  );

  if (bestScore < minThreshold || !bestIssueId) {
    return null;
  }

  const issue = issuesKB[bestIssueId];
  if (!issue) return null;

  const displayName = issue.display_name || bestIssueId;
  let signals = overlapSignals(scenarioText, model.corpus_texts[bestRow] || "");
  if (signals.length === 0 && Array.isArray(issue.prototype_texts)) {
    signals = overlapSignals(scenarioText, issue.prototype_texts.join(" "));
  }

  if (bestScore < 0.18 && signals.length === 0) {
    return null;
  }

  let reason = `The scenario matched the '${displayName}' issue type based on similarity to a curated prototype description of that issue`;
  if (signals.length > 0) {
    reason += `; overlapping signals: ${signals.join(", ")}`;
  }
  reason += ".";

  return {
    issue_id: bestIssueId,
    display_name: displayName,
    similarity_score: bestScore,
    issue_match_reason: reason,
    scenario_signals: signals,
  };
}

function overlapSignals(scenarioText: string, prototypeText: string): string[] {
  function tokenize(text: string): Set<string> {
    const s = new Set<string>();
    const ascii = text.toLowerCase().match(/[a-z]{3,}/g) || [];
    const indic = text.match(/[\u0C80-\u0CFF]{2,}|[\u0900-\u097F]{2,}/g) || [];
    for (const w of ascii) s.add(w);
    for (const w of indic) s.add(w);
    return s;
  }

  const setA = tokenize(scenarioText);
  const setB = tokenize(prototypeText);
  const overlap: string[] = [];
  for (const w of setA) {
    if (setB.has(w) && !SIGNAL_NOISE.has(w)) {
      overlap.push(w);
    }
  }
  overlap.sort();
  return overlap.slice(0, MAX_SIGNALS);
}

function rerankCandidates(
  scenarioText: string,
  _domainId: string,
  candidateRows: number[],
  similarities: number[],
  corpusIssueIds: string[],
): [number, number, string | null] {
  const sLower = scenarioText.toLowerCase();
  const sClean = sLower.replace(/[\-_]/g, " ");

  const hasAny = (phrases: string[]) =>
    phrases.some((p) => sLower.includes(p) || sClean.includes(p));

  const issueBest = new Map<string, { rawScore: number; row: number }>();

  for (let i = 0; i < candidateRows.length; i++) {
    const row = candidateRows[i];
    const iid = corpusIssueIds[row];
    const simF = similarities[i];
    const curr = issueBest.get(iid);
    if (!curr || simF > curr.rawScore) {
      issueBest.set(iid, { rawScore: simF, row });
    }
  }

  const reranked = new Map<string, number>();

  for (const [iid, { rawScore }] of issueBest.entries()) {
    let adj = rawScore;

    // Hard-negative penalties
    if (iid === "cheque_bounce_statutory_notice_138" && !hasAny(["cheque", "check"])) adj -= 0.40;
    if (iid === "fraudulent_active_concealment_used_car_sale" && !hasAny(["car", "vehicle", "automobile", "odometer"])) adj -= 0.40;
    if (iid === "automobile_manufacturing_defect_lemon_vehicle" && !hasAny(["car", "vehicle", "automobile", "odometer", "clutch", "engine", "brake"])) adj -= 0.40;
    if (iid === "holiday_timeshare_membership_scam" && !hasAny(["timeshare", "holiday", "resort", "vacation"])) adj -= 0.40;
    if (["gender_wage_gap_unequal_pay", "gender_wage_discrimination"].includes(iid) && !hasAny(["gender", "women", "female", "male", "sex", "men and women", "unequal pay"])) adj -= 0.40;
    if (["hit_and_run_solatium_fund_claim", "mact_accident_compensation_claim"].includes(iid) && !hasAny(["accident", "tribunal", "mact", "hit and run", "crash", "collision", "injury", "fatal", "solatium"])) adj -= 0.40;
    if (iid === "fake_charity_donation_fraud" && !hasAny(["charity", "donation", "orphanage", "ngo"])) adj -= 0.40;
    if (iid === "credit_card_reward_points_expiry_link" && !hasAny(["reward", "point", "redeem", "expiry link"])) adj -= 0.35;
    if (iid === "fastag_recharge_wallet_phishing" && !hasAny(["fastag", "toll"])) adj -= 0.35;
    if (iid === "overseas_cyber_slave_job_trafficking" && !hasAny(["overseas", "abroad", "cambodia", "myanmar", "laos", "slave", "traffick"])) adj -= 0.35;
    if (iid === "google_review_rating_task_scam" && !hasAny(["google review", "rating task", "youtube like"])) adj -= 0.30;
    if (iid === "packaged_food_misleading_nutrition_claims" && !hasAny(["packaged food", "nutrition label", "fssai"])) adj -= 0.25;
    if (iid === "cinema_hall_water_confiscation_mrp" && !hasAny(["cinema", "multiplex", "theater", "water bottle"])) adj -= 0.35;
    if (iid === "e_commerce_refusal_of_open_box_delivery" && !hasAny(["open box", "open-box", "parcel", "stone", "soap", "brick", "delivered"])) adj -= 0.25;
    if (iid === "two_wheeler_pillion_helmet_challan_dispute" && !hasAny(["pillion", "passenger on bike", "sitting behind"])) adj -= 0.20;

    // Canonical intent bonuses
    if (iid === "otp_fraud" && hasAny(["otp", "one-time password", "asked for otp", "share otp", "shared the code"])) adj += 0.25;
    if (iid === "phishing" && hasAny(["phishing", "phishing link", "net banking", "login credentials", "fake website", "bank link"])) adj += 0.35;
    if (iid === "ecommerce_fake_seller_fraud" && hasAny(["fake seller", "fake listing", "rental listing", "fake pg", "nobroker", "marketplace"])) adj += 0.35;
    if (iid === "recruitment_job_offer_fraud" && hasAny(["recruitment", "job offer", "registration fee", "employment agency", "hr recruiter", "part time job"])) adj += 0.35;
    if (["sim_swap_fraud", "identity_theft"].includes(iid) && hasAny(["sim swap", "duplicate sim", "network lost", "cloned sim"])) adj += 0.25;
    if (["sextortion_fraud", "deepfake_extortion"].includes(iid) && hasAny(["sextortion", "video call", "morphed", "naked", "pornograph", "nude", "morphing", "morphed my photo", "blackmail", "blackmailing"])) adj += 0.35;
    if (iid === "qr_code_fraud" && hasAny(["qr code", "qr", "scan to receive"])) adj += 0.25;
    if (iid === "card_cloning_skimming" && hasAny(["skimming", "cloning", "pos transaction while abroad", "international pos", "physical card was securely in my pocket"])) adj += 0.25;
    if (["aeps_biometric_aadhaar_money_theft", "aeps_fingerprint_cloning_fraud"].includes(iid) && hasAny(["aeps", "biometric", "fingerprint cloning", "mini atm", "mini-atm"])) adj += 0.30;
    if (iid === "electricity_bill_sms_apk_scam" && hasAny(["electricity bill", "bill update apk", "malicious electricity"])) adj += 0.35;
    if (["ai_voice_clone_virtual_kidnapping", "deepfake_extortion"].includes(iid) && hasAny(["voice clone", "ai generative audio", "virtual kidnapping", "ransom"])) adj += 0.35;
    if (iid === "whatsapp_account_call_forwarding_hijack" && hasAny(["call forwarding", "star code", "cloned my whatsapp"])) adj += 0.35;
    if (iid === "fake_crypto_arbitrage_telegram_ponzi" && hasAny(["crypto arbitrage", "vip trading whatsapp", "fake sebi"])) adj += 0.30;
    if (["rbi_zero_liability_unauthorized_transaction", "upi_wrong_transfer_reversal_delay"].includes(iid) && hasAny(["zero liability", "timeout error", "auto-reversal", "auto reversal", "wrong transfer"])) adj += 0.35;
    if (iid === "unauthorized_account_access" && hasAny(["strange device logged in", "unauthorized access"])) adj += 0.25;

    // Consumer
    if (["e_commerce_refusal_of_open_box_delivery", "unfair_trade_practice", "defective_product"].includes(iid) && hasAny(["stone", "soap", "brick", "bar of soap", "wrong item", "empty box", "fake product", "counterfeit", "open box", "parcel", "courier", "missing item"])) adj += 0.35;
    if (["defective_product", "defective_mobile_green_line_display_after_update"].includes(iid) && hasAny(["defective", "motherboard", "stopped working in", "dead unit", "hardware"])) adj += 0.22;
    if (["unfair_trade_practice", "defective_product"].includes(iid) && hasAny(["second-hand car", "second hand car", "altered odometer", "odometer", "certified vehicle"])) adj += 0.35;
    if (["automobile_manufacturing_defect_lemon_vehicle", "defective_product"].includes(iid) && hasAny(["engine fault", "dealer not doing repairs", "lemon", "manufacturing defect", "bought a new vehicle"])) adj += 0.35;
    if (["dark_patterns_hidden_charges", "unfair_trade_practice"].includes(iid) && hasAny(["convenience fees", "convenience fee", "hidden charges", "drip pricing"])) adj += 0.35;
    if (iid === "hotel_restaurant_mandatory_service_charge" && hasAny(["service charge", "mandatory service charge", "restaurant", "food bill"])) adj += 0.35;
    if (["refund_denial", "e_commerce_refusal_of_open_box_delivery"].includes(iid) && hasAny(["refund", "refuses to refund", "money back", "cancelled my paid order", "canceled my order and did not issue a refund", "did not issue a refund", "money not refunded"])) adj += 0.35;
    if (iid === "medical_negligence_deficiency" && hasAny(["doctor", "hospital", "negligence", "wrong medicine", "patient", "harmed", "died", "treatment"])) adj += 0.35;
    if (iid === "service_deficiency" && hasAny(["repair agency", "technician", "ac repair", "servicing", "service was bad", "broadband", "slow speed", "clutch plate", "clutch pedal", "power surge", "voltage fluctuation", "transformer", "bescom", "non-maintenance charges", "sms alert fees", "sms fees", "account penalties", "damaged the equipment", "equipment"])) adj += 0.35;
    if (iid === "misleading_advertisement" && hasAny(["advertised", "advertisement", "false claim", "dietary supplement"])) adj += 0.22;
    if (["insurance_claim_rejection_dispute", "health_insurance_claim_arbitrary_rejection", "insurance_claim_arbitrary_rejection"].includes(iid) && hasAny(["health insurance", "mediclaim", "claim rejected", "gall bladder", "surgery claim", "insurance claim"])) adj += 0.25;
    if (iid === "flight_delay_cancellation_compensation" && hasAny(["flight", "airline", "airport", "flight delay", "hours delay", "meals"])) adj += 0.35;

    // Traffic
    if (hasAny(["bribe", "bribery", "chai paani", "chai-paani", "speed money", "unofficial cash", "illegal gratification", "under the table", "demanded cash", "demanded 500", "demanded 1000", "demanded 2000", "without receipt", "without challan", "cash to let me go", "asking bribe"])) {
      if (iid === "bribe_demand") adj += 0.45;
      else if (["triple_riding_pillion_child_dispute", "juvenile_minor_driving_parent_penalty", "unlawful_towing", "digital_documents_refusal_digilocker_mparivahan", "uninsured_vehicle_challan_portal_sync_delay", "traffic_signal_camera_red_light_yellow_light_glitch", "emergency_vehicle_passage_challan_dispute", "seatbelt_helmet_camera_dispute"].includes(iid)) {
        adj -= 0.40;
      }
    }

    if (iid === "wrong_side_police_diversion_defense" && hasAny(["police directed", "police instructed", "diversion", "traffic diversion", "diverting all vehicles"])) adj += 0.35;
    if (iid === "seatbelt_helmet_camera_dispute" && hasAny(["helmet", "seatbelt", "headgear", "camera challan"])) adj += 0.25;
    if (iid === "drunk_driving_breathalyzer_dispute" && hasAny(["drunk", "alcohol", "breath", "bac", "breathalyzer"])) adj += 0.25;
    if (["digital_documents_refusal_digilocker_mparivahan", "document_acceptance_or_verification"].includes(iid) && hasAny(["digilocker", "mparivahan", "digital license", "electronic documents", "failed to produce"])) adj += 0.30;
    if (["uninsured_vehicle_vahan_sync_delay_fine", "uninsured_vehicle_challan_portal_sync_delay"].includes(iid) && hasAny(["uninsured", "third party insurance", "without insurance", "third-party insurance", "third party"])) adj += 0.35;
    if (["emergency_vehicle_passage_red_light_challan", "emergency_vehicle_obstruction_dispute", "emergency_vehicle_passage_challan_dispute"].includes(iid) && hasAny(["emergency", "ambulance", "siren"])) adj += 0.35;
    if (iid === "driving_without_licence_challan_dispute" && hasAny(["never obtained", "without a driving license", "without driving license", "no license"])) adj += 0.35;
    if (["one_way_no_entry_signage_obscured", "wrongful_challan"].includes(iid) && hasAny(["obscured by overgrown", "tree branches", "refused to ply", "metered journey", "overspeeding ticket"])) adj += 0.35;
    if (["hsrp_number_plate_challan_dispute", "high_security_registration_plate_hsrp_dispute", "wrongful_challan"].includes(iid) && hasAny(["hsrp", "number plate", "registration plate"])) adj += 0.35;
    if (iid === "traffic_signal_camera_red_light_yellow_light_glitch" && hasAny(["red light", "traffic signal was green", "signal was green", "yellow light glitch", "camera sent a fine"])) adj += 0.40;
    if (iid === "illegal_vehicle_key_confiscation_by_constable" && hasAny(["keys", "took my keys", "confiscated keys", "bike key", "police constable took away"])) adj += 0.40;
    if (iid === "unlawful_towing_occupant_inside_vehicle" && hasAny(["towed", "towing", "inside vehicle"])) adj += 0.35;
    if (["hit_and_run_solatium_fund_claim", "mact_accident_compensation_claim"].includes(iid) && hasAny(["hit and run", "accident compensation", "solatium", "fatal road crash", "fled without rendering"])) adj += 0.35;

    // Workplace
    if (["unpaid_wages", "delayed_wages"].includes(iid) && hasAny(["unpaid wages", "salary unpaid", "delayed salary", "3 months salary", "wages withheld", "has not paid salary", "salary for the last", "not paid salary"])) adj += 0.30;
    if (["unauthorized_deduction", "unilateral_laptop_damage_deduction_exit"].includes(iid) && hasAny(["deduction", "deducted from salary", "breakage deduction", "damage deduction", "penalty for delayed software", "illegally deducted"])) adj += 0.35;
    if (["unlawful_termination_without_due_process", "notice_period_exorbitant_deduction_exit"].includes(iid) && hasAny(["relieving letter", "experience certificate", "retrenchment", "terminated without retrenchment", "180 days of service", "resigning", "resigning from the company"])) adj += 0.35;
    if (["gratuity_withholding_dispute", "gratuity_withheld_past_5_years_service"].includes(iid) && hasAny(["gratuity", "5 years service"])) adj += 0.30;
    if (["maternity_benefit_paid_leave_denial", "maternity_leave_salary_denial_or_termination"].includes(iid) && hasAny(["pregnant", "pregnancy", "maternity"])) adj += 0.30;
    if (["overtime_wage_denial", "casual_contract_worker_overtime_wage_theft"].includes(iid) && hasAny(["overtime", "extra hours", "12 hours daily", "12 hours a day", "double rate", "not getting paid overtime"])) adj += 0.35;
    if (["minimum_wage_violation", "floor_wage_violation_remote_gig_contractors"].includes(iid) && hasAny(["minimum wage", "paying less than the minimum wage", "underpaid"])) adj += 0.35;
    if (iid === "posh_workplace_sexual_harassment_complaint" && hasAny(["sexual harassment", "posh", "internal committee", "icc"])) adj += 0.30;
    if (iid === "freelance_vendor_non_payment" && hasAny(["freelance", "freelancer", "ui designer", "service contract"])) adj += 0.35;
    if (iid === "construction_worker_safety_wage_default" && hasAny(["construction", "builder", "bocw", "scaffolding", "safety harness", "safety helmets", "site labourers", "daily wage labourers"])) adj += 0.40;
    if (iid === "workplace_injury_compensation_denial" && hasAny(["injury compensation", "injured on duty", "disablement", "factory accident", "hand fracture", "spinal injury", "machine accident"])) adj += 0.40;
    if (iid === "child_labour_exploitation_workplace" && hasAny(["child labour", "minor employed", "12-year-old child", "under 14", "schooling denied", "child working in restaurant"])) adj += 0.40;

    // Contractual
    if (iid === "cheque_bounce_statutory_notice_138" && hasAny(["cheque", "check", "dishonoured", "bounced", "insufficient funds", "stop payment", "stop-payment", "bounced without money"])) adj += 0.35;
    if (iid === "commercial_debt_interest_claim" && hasAny(["commercial interest", "interest on overdue", "interest act", "statutory interest claim", "interest on debt"])) adj += 0.40;
    if (iid === "power_of_attorney_unauthorized_execution" && hasAny(["power of attorney", "poa", "attorney holder", "revoked poa", "attorney-in-fact"])) adj += 0.40;
    if (["non_compete_clause_employment_trade_restraint", "non_compete_clause_dispute"].includes(iid) && hasAny(["non-compete", "non compete", "liquidated damages 10 lakhs", "restraint of trade"])) adj += 0.35;
    if (["security_deposit_dispute", "landlord_security_deposit_withheld_unjustly", "tenancy_security_deposit_unlawful_deduction"].includes(iid) && hasAny(["security deposit", "rental deposit", "landlord refused deposit", "water seepage", "plumbing alterations", "walls", "advance money", "vacating the house", "owner is not returning"])) adj += 0.35;
    if (iid === "commercial_lease_lock_in_penalty_dispute" && hasAny(["locked out", "padlock", "retail store tenant", "lease agreement", "evicted overnight"])) adj += 0.35;
    if (iid === "commercial_vendor_raw_material_delivery_default" && hasAny(["registered msme", "msme", "auto components", "corporate manufacturer", "wholesale grain", "industrial fasteners", "steel bolts", "hydraulic press"])) adj += 0.45;
    if (["commercial_vendor_raw_material_delivery_default", "breach_of_contract"].includes(iid) && hasAny(["merchant took the goods", "goods from my shop", "did not pay"])) adj += 0.35;
    if (iid === "breach_of_contract" && hasAny(["commercial land", "registered sale agreement", "refuses to execute", "partnership firm siphoned", "delivery milestone", "unconditional 30-day extension"])) adj += 0.35;
    if (iid === "coercion_duress_agreement_dispute" && hasAny(["coerced", "threat of violence", "blank stamp paper", "moneylender"])) adj += 0.30;
    if (iid === "time_barred_debt_written_promise_breach" && hasAny(["time-barred", "limitation", "6 years ago", "old invoice"])) adj += 0.30;

    reranked.set(iid, adj);
  }

  if (reranked.size === 0) {
    return [candidateRows[0], 0.0, null];
  }

  let bestIid: string | null = null;
  let bestScore = -Infinity;
  for (const [iid, score] of reranked.entries()) {
    if (score > bestScore) {
      bestScore = score;
      bestIid = iid;
    }
  }

  if (!bestIid) {
    return [candidateRows[0], 0.0, null];
  }

  const bestRow = issueBest.get(bestIid)!.row;
  const cappedScore = Math.min(Math.max(bestScore, 0.0), 1.0);
  return [bestRow, cappedScore, bestIid];
}
