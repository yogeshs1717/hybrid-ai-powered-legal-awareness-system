export type ConfidenceLabel = "High" | "Medium" | "Low";

export type LegalInformationStatus =
  | "provisions_available"
  | "no_verified_provision_available"
  | "unknown_scenario";

export interface DomainAnalysis {
  id: string;
  display_name: string;
  confidence: number;
  confidence_label: ConfidenceLabel;
}

export interface IssueAnalysis {
  id: string | null;
  display_name: string | null;
  similarity_score: number | null;
  issue_match_reason: string | null;
}

export interface Analysis {
  domain: DomainAnalysis;
  issue: IssueAnalysis;
  scenario_signals: string[];
}

export interface OfficialSource {
  name: string;
  url: string | null;
}

export interface LegalProvision {
  act_id: string;
  act: string;
  section: string;
  title: string;
  simplified_explanation: string;
  provision_relevance_rationale: string;
  official_source: OfficialSource;
  relevance_classification?: string;
  applicable_legal_elements?: string[];
  applicability_conditions?: string[];
  missing_facts?: string[];
  exceptions?: string[];
  verification_status?: string;
}

export type PortalPriority = "immediate" | "primary" | "secondary";

export interface Portal {
  name: string;
  official_url: string;
  purpose: string;
  priority: PortalPriority;
}

export interface DriverAnswerSummary {
  short_direct_answer: string;
  what_to_do: string[];
  exact_law_sections: {
    act: string;
    section: string;
    title: string;
    official_url: string | null;
  }[];
  your_rights: string[];
}

export interface AnalyzeResponse {
  success: true;
  request_id: string;
  original_query?: string;
  normalized_query_en?: string;
  answer_en?: DriverAnswerSummary;
  analysis: Analysis;
  legal_provisions: LegalProvision[];
  legal_information_status: LegalInformationStatus;
  action_steps: string[];
  portals: Portal[];
  low_confidence_warning: boolean;
  needs_clarification: boolean;
  clarification_question: string | null;
  is_valid_scenario?: boolean;
  fallback_message?: string | null;
  historical_law_note?: string | null;
  detected_language?: string;
  language_confidence?: number;
  detected_script?: string;
  is_code_mixed?: boolean;
  disclaimer: string;
  language?: string;
}

export interface DomainModelData {
  classes: string[];
  intercept: number[];
  vocab: Record<string, number>;
  idf: number[];
  coef: number[][];
}

export interface IssueModelData {
  vocab: Record<string, number>;
  idf: number[];
  corpus_issue_ids: string[];
  corpus_texts: string[];
  rows: [number, number][][];
}

export interface KnowledgeBaseData {
  acts: Record<string, any>;
  issue_actions_portals: Record<string, any>;
  issue_mappings: Record<string, any>;
}

export interface Env {
  ASSETS: Fetcher;
  AI?: any;
  ENVIRONMENT?: string;
  ALLOWED_ORIGINS?: string;
  GEMINI_API_KEY?: string;
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  GEMINI_MODEL?: string;
  OPENAI_MODEL?: string;
  ANTHROPIC_MODEL?: string;
  OPENROUTER_MODEL?: string;
}
