import type {
  AnalyzeResponse,
  ConfidenceLabel,
} from "./types.ts";
import type { IssueDetectionResult } from "./issueDetector.ts";
import type { LegalIntelligenceResult } from "./legalEngine.ts";
import { evaluateScenario } from "./scenarioValidator.ts";

export const DOMAIN_DISPLAY_NAMES: Record<string, string> = {
  cyber_fraud: "Cyber Fraud",
  consumer_issues: "Consumer Issues",
  traffic_enforcement: "Traffic Enforcement",
  workplace_wage: "Workplace / Wage",
  contractual_disputes: "Contractual Disputes",
};

export const DISCLAIMER =
  "DISCLAIMER: This system provides legal awareness and informational guidance only. " +
  "It is NOT a qualified legal practitioner, advocate, or law firm, and does NOT provide legal advice. " +
  "Statutory provisions and procedures are subject to legislative amendment, judicial interpretation, " +
  "and state-specific jurisdictional rules. No advocate-client relationship is created. " +
  "For formal legal advice or court representation, consult an advocate enrolled with the Bar Council of India.";

const CLARIFICATION_QUESTIONS: Record<string, string> = {
  cyber_fraud:
    "Could you describe what happened in more detail — for example, whether it involved a call or message, a link or website, an OTP, or access to one of your accounts?",
  consumer_issues:
    "Could you describe the purchase or service in more detail — what you paid for, what you received, and what the seller or provider said when you raised it?",
  traffic_enforcement:
    "Could you describe the situation in more detail — for example, whether it involved a fine, your documents, or your vehicle, and what the officer said or did?",
  workplace_wage:
    "Could you describe your work situation in more detail — for example, whether you are an employee, how much is unpaid or deducted, and since when?",
  contractual_disputes:
    "Could you describe the agreement in more detail — what was agreed, what the other party did or did not do, and whether anything was put in writing?",
};
const DEFAULT_CLARIFICATION =
  "Could you describe your situation in a little more detail, including what happened, who was involved, and when?";

export function confidenceLabel(conf: number): ConfidenceLabel {
  if (conf >= 0.80) return "High";
  if (conf >= 0.65) return "Medium";
  return "Low";
}

export function buildAnalyzeResponse(
  requestId: string,
  scenarioText: string,
  domainPred: { domain_id: string; confidence: number },
  issueDet: IssueDetectionResult | null,
  intelligence: LegalIntelligenceResult,
  languageInfo?: {
    detected_language?: string;
    language_confidence?: number;
    detected_script?: string;
    is_code_mixed?: boolean;
  },
): AnalyzeResponse {
  const evaluation = evaluateScenario(scenarioText, domainPred, issueDet);
  if (!evaluation.is_valid) {
    const fallbackMsg = evaluation.fallback_message || DEFAULT_CLARIFICATION;
    return {
      success: true,
      request_id: requestId,
      analysis: {
        domain: {
          id: "unknown",
          display_name: "Unrecognized Legal Scenario",
          confidence: 0,
          confidence_label: "Low",
        },
        issue: {
          id: null,
          display_name: null,
          similarity_score: null,
          issue_match_reason: null,
        },
        scenario_signals: [],
      },
      legal_provisions: [],
      legal_information_status: "unknown_scenario",
      action_steps: [],
      portals: [],
      low_confidence_warning: true,
      needs_clarification: true,
      clarification_question: fallbackMsg,
      is_valid_scenario: false,
      fallback_message: fallbackMsg,
      detected_language: languageInfo?.detected_language || "en",
      language_confidence: languageInfo?.language_confidence || 1.0,
      detected_script: languageInfo?.detected_script || "Latin",
      is_code_mixed: languageInfo?.is_code_mixed || false,
      disclaimer: DISCLAIMER,
    };
  }

  const effectiveIssue = evaluation.effective_issue;
  const confLabel = confidenceLabel(domainPred.confidence);
  const lowConfidence =
    domainPred.confidence < 0.60 || effectiveIssue === null;
  const needsClarification = lowConfidence;

  let clarificationQ: string | null = null;
  if (needsClarification) {
    clarificationQ =
      intelligence.targeted_clarification ||
      CLARIFICATION_QUESTIONS[domainPred.domain_id] ||
      DEFAULT_CLARIFICATION;
  }

  return {
    success: true,
    request_id: requestId,
    analysis: {
      domain: {
        id: domainPred.domain_id,
        display_name:
          DOMAIN_DISPLAY_NAMES[domainPred.domain_id] || domainPred.domain_id,
        confidence: domainPred.confidence,
        confidence_label: confLabel,
      },
      issue: {
        id: effectiveIssue ? effectiveIssue.issue_id : null,
        display_name: effectiveIssue ? effectiveIssue.display_name : null,
        similarity_score: effectiveIssue ? effectiveIssue.similarity_score : null,
        issue_match_reason: effectiveIssue ? effectiveIssue.issue_match_reason : null,
      },
      scenario_signals: effectiveIssue ? effectiveIssue.scenario_signals : [],
    },
    legal_provisions: effectiveIssue ? intelligence.legal_provisions : [],
    legal_information_status: effectiveIssue
      ? intelligence.legal_information_status
      : "no_verified_provision_available",
    action_steps: effectiveIssue ? intelligence.action_steps : [],
    portals: effectiveIssue ? intelligence.portals : [],
    low_confidence_warning: lowConfidence,
    needs_clarification: needsClarification,
    clarification_question: clarificationQ,
    is_valid_scenario: true,
    fallback_message: null,
    historical_law_note: intelligence.historical_law_note,
    detected_language: languageInfo?.detected_language || "en",
    language_confidence: languageInfo?.language_confidence || 1.0,
    detected_script: languageInfo?.detected_script || "Latin",
    is_code_mixed: languageInfo?.is_code_mixed || false,
    disclaimer: DISCLAIMER,
  };
}
