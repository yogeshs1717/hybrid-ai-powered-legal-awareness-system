import type { KnowledgeBaseData, LegalProvision, Portal } from "./types.ts";
import {
  detectHistoricalIncident,
  evaluateStatutoryProvision,
} from "./statutoryValidator.ts";

const ELIGIBLE_VERIFICATION_STATUSES = new Set([
  "pending_manual_verification",
  "manually_verified",
]);
const ELIGIBLE_PROVISION_STATUSES = new Set(["in_force", "unverified"]);

const PRIORITY_ORDER: Record<string, number> = {
  immediate: 0,
  primary: 1,
  secondary: 2,
};
const MAX_PORTALS = 3;
const MAX_ACTION_STEPS = 5;

export interface LegalIntelligenceResult {
  legal_information_status: "provisions_available" | "no_verified_provision_available";
  legal_provisions: LegalProvision[];
  action_steps: string[];
  portals: Portal[];
  historical_law_note: string | null;
  targeted_clarification: string | null;
}

export function retrieveLegalIntelligence(
  issueId: string | null,
  scenarioText: string,
  kb: KnowledgeBaseData,
): LegalIntelligenceResult {
  const historicalNote = detectHistoricalIncident(scenarioText);

  if (!issueId || !kb.issue_mappings[issueId]) {
    return {
      legal_information_status: "no_verified_provision_available",
      legal_provisions: [],
      action_steps: [],
      portals: [],
      historical_law_note: historicalNote,
      targeted_clarification: null,
    };
  }

  const issue = kb.issue_mappings[issueId];
  const domainId = issue.domain_id || "";
  const provisions: LegalProvision[] = [];
  let targetedClarification: string | null = null;

  const refs = issue.provision_references || [];
  for (const ref of refs) {
    const actId = ref.act_id;
    const sectionId = ref.section_id;

    const act = kb.acts[actId];
    if (!act) continue;

    const section = act.sections ? act.sections[sectionId] : null;
    if (!section) continue;

    const verificationOk = ELIGIBLE_VERIFICATION_STATUSES.has(
      section.verification?.status,
    );
    const statusOk = ELIGIBLE_PROVISION_STATUSES.has(section.provision_status);
    if (!verificationOk || !statusOk) continue;

    let relevanceClass = ref.relevance_classification || "DIRECTLY_APPLICABLE";
    let elements = [...(ref.applicable_legal_elements || [])];
    let conditions = [...(ref.applicability_conditions || [])];
    let missing = [...(ref.missing_facts || [])];
    let exceptions = [...(ref.exceptions || [])];

    if (scenarioText) {
      const val = evaluateStatutoryProvision(
        scenarioText,
        domainId,
        issueId,
        actId,
        sectionId,
      );
      if (val.is_excluded) {
        continue;
      }
      relevanceClass = val.relevance_classification;
      if (val.applicable_legal_elements?.length) elements = val.applicable_legal_elements;
      if (val.applicability_conditions?.length) conditions = val.applicability_conditions;
      if (val.missing_facts?.length) missing = val.missing_facts;
      if (val.exceptions?.length) exceptions = val.exceptions;
      if (val.clarification_question && !targetedClarification) {
        targetedClarification = val.clarification_question;
      }
    }

    provisions.push({
      act_id: actId,
      act: act.official_act_name || act.short_name || actId,
      section: `Section ${section.section_number || sectionId}`,
      title: section.official_section_title || "",
      simplified_explanation: section.simplified_explanation || "",
      provision_relevance_rationale: ref.provision_relevance_rationale || "",
      official_source: {
        name: act.official_source_name || "",
        url: act.official_source_url || null,
      },
      relevance_classification: relevanceClass,
      applicable_legal_elements: elements,
      applicability_conditions: conditions,
      missing_facts: missing,
      exceptions: exceptions,
      verification_status: section.verification?.status || "pending_manual_verification",
    });
  }

  // Guidance & action steps
  const issueGuidance = kb.issue_actions_portals.issue_guidance || {};
  const guidance = issueGuidance[issueId] || {};
  const actionSteps = (guidance.action_steps || []).slice(0, MAX_ACTION_STEPS);

  // Portals
  const portalRegistry = kb.issue_actions_portals.portals || {};
  const portalIds =
    guidance.portal_ids ||
    kb.issue_actions_portals.portals_by_issue?.[issueId] ||
    [];

  const rawPortals: any[] = [];
  for (const pid of portalIds) {
    if (portalRegistry[pid]) {
      rawPortals.push(portalRegistry[pid]);
    }
  }

  rawPortals.sort((a, b) => {
    const pA = PRIORITY_ORDER[a.priority] ?? 99;
    const pB = PRIORITY_ORDER[b.priority] ?? 99;
    return pA - pB;
  });

  const portals: Portal[] = rawPortals.slice(0, MAX_PORTALS).map((p) => ({
    name: p.name || "",
    official_url: p.official_url || "",
    purpose: p.purpose || "",
    priority: p.priority || "secondary",
  }));

  const status =
    provisions.length > 0
      ? "provisions_available"
      : "no_verified_provision_available";

  return {
    legal_information_status: status,
    legal_provisions: provisions,
    action_steps: actionSteps,
    portals,
    historical_law_note: historicalNote,
    targeted_clarification: targetedClarification,
  };
}
