import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion, type Variants } from "framer-motion";
import {
  CheckCircle2,
  ChevronDown,
  FileText,
  Languages,
  Loader2,
  Pencil,
  Scale,
  ShieldCheck,
  AlertCircle,
} from "lucide-react";
import type { AnalyzeResponse } from "@/types/contract";
import type { LangCode } from "@/components/Translation";
import { DomainResultCard } from "@/components/legal/DomainResultCard";
import { IssueResultCard } from "@/components/legal/IssueResultCard";
import { ProvisionCard } from "@/components/legal/ProvisionCard";
import { ActionSteps } from "@/components/legal/ActionSteps";
import { PortalList } from "@/components/legal/PortalList";
import { NoVerifiedProvisionState } from "@/components/legal/NoVerifiedProvisionState";
import { LowConfidenceBanner } from "@/components/legal/LowConfidenceBanner";
import { MandatoryDisclaimer } from "@/components/legal/MandatoryDisclaimer";
import { UnknownScenarioFallbackCard } from "@/components/legal/UnknownScenarioFallbackCard";

const BASE = import.meta.env.VITE_API_BASE ?? "/api";

function useVariants() {
  const reduce = useReducedMotion();
  const container: Variants = {
    hidden: {},
    show: {
      transition: { staggerChildren: reduce ? 0 : 0.08, delayChildren: 0.02 },
    },
  };
  const item: Variants = {
    hidden: reduce ? { opacity: 1, y: 0 } : { opacity: 0, y: 14 },
    show: {
      opacity: 1,
      y: 0,
      transition: { duration: 0.35, ease: [0.22, 1, 0.36, 1] },
    },
  };
  return { container, item };
}

function buildFallbackSummary(data: AnalyzeResponse) {
  if (data.answer_en) return data.answer_en;
  const firstProv = data.legal_provisions?.[0];
  const shortDirectAnswer = firstProv?.simplified_explanation
    ? firstProv.simplified_explanation.split(/(?<=[.!?])\s+/).slice(0, 2).join(" ")
    : data.analysis.issue.issue_match_reason || data.clarification_question || "";
  const yourRights: string[] = [];
  for (const p of data.legal_provisions || []) {
    for (const arr of [p.applicability_conditions, p.exceptions, p.applicable_legal_elements]) {
      if (Array.isArray(arr)) {
        for (const item of arr) {
          if (item && !yourRights.includes(item)) yourRights.push(item);
          if (yourRights.length >= 3) break;
        }
      }
      if (yourRights.length >= 3) break;
    }
    if (yourRights.length >= 3) break;
  }
  return {
    short_direct_answer: shortDirectAnswer,
    what_to_do: (data.action_steps || []).slice(0, 4),
    exact_law_sections: (data.legal_provisions || []).slice(0, 4).map((p) => ({
      act: p.act,
      section: p.section,
      title: p.title,
      official_url: p.official_source?.url || null,
    })),
    your_rights: yourRights,
  };
}

export function ResultView({
  data,
  scenario,
  onReset,
  onEdit,
  onSelectExample,
}: {
  data: AnalyzeResponse;
  scenario?: string;
  onReset?: () => void;
  onEdit?: () => void;
  onSelectExample?: (scenarioText: string) => void;
}) {
  const { container, item } = useVariants();
  const translationCacheRef = useRef<Map<string, AnalyzeResponse>>(new Map());
  const [displayLang, setDisplayLang] = useState<LangCode>("en");
  const [translatedData, setTranslatedData] = useState<AnalyzeResponse>(data);
  const [isTranslating, setIsTranslating] = useState(false);
  const [translateError, setTranslateError] = useState<string | null>(null);

  // Every new query result starts in plain English ("en") by default.
  useEffect(() => {
    translationCacheRef.current.clear();
    translationCacheRef.current.set(`${data.request_id}:en`, data);
    setDisplayLang("en");
    setTranslatedData(data);
    setIsTranslating(false);
    setTranslateError(null);
  }, [data]);

  const requestTranslation = async (target: LangCode) => {
    setTranslateError(null);
    if (target === "en") {
      setDisplayLang("en");
      setTranslatedData(translationCacheRef.current.get(`${data.request_id}:en`) ?? data);
      return;
    }

    const cacheKey = `${data.request_id}:${target}`;
    const cached = translationCacheRef.current.get(cacheKey);
    if (cached) {
      setDisplayLang(target);
      setTranslatedData(cached);
      return;
    }

    setIsTranslating(true);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch(`${BASE}/translate`, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ response: data, target }),
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`Translation failed (HTTP ${res.status}).`);
      }
      const payload = await res.json();
      if (!payload?.translatedResponse) {
        throw new Error("Invalid translation payload received.");
      }
      translationCacheRef.current.set(cacheKey, payload.translatedResponse);
      setDisplayLang(target);
      setTranslatedData(payload.translatedResponse);
    } catch (err) {
      const message =
        (err as Error).name === "AbortError"
          ? "Translation timed out. Showing English result."
          : "Could not translate right now. Showing English result.";
      setTranslateError(message);
      setDisplayLang("en");
      setTranslatedData(data);
    } finally {
      window.clearTimeout(timeoutId);
      setIsTranslating(false);
    }
  };

  // Top Translate button (LanguageDropdown) is the single trigger to translate the displayed result.
  useEffect(() => {
    const onLangChange = (e: Event) => {
      const lang = (e as CustomEvent<LangCode>).detail;
      if (lang === "en" || lang === "hi" || lang === "kn") {
        void requestTranslation(lang);
      }
    };
    window.addEventListener("legallens:langchange", onLangChange);
    return () => window.removeEventListener("legallens:langchange", onLangChange);
  });

  const activeData = translatedData;
  const isUnknownScenario =
    activeData.is_valid_scenario === false ||
    activeData.legal_information_status === "unknown_scenario" ||
    activeData.analysis.domain.id === "unknown";

  const hasProvisions =
    activeData.legal_information_status === "provisions_available" &&
    activeData.legal_provisions.length > 0;
  const issue = activeData.analysis.issue;
  const hasIssue = issue.id != null && issue.display_name != null;
  const driverSummary = buildFallbackSummary(activeData);

  const showUnderstoodNote =
    Boolean(data.normalized_query_en) &&
    Boolean(data.detected_language && data.detected_language !== "en") &&
    data.normalized_query_en !== (data.original_query || scenario);

  return (
    <motion.div
      data-no-translate="true"
      lang={displayLang}
      variants={container}
      initial="hidden"
      animate="show"
      className="mx-auto flex w-full max-w-3xl flex-col gap-4 sm:gap-5"
    >
      {isTranslating && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2.5 rounded-xl border-2 border-[#00c5ff]/50 bg-[#00c5ff]/10 px-4 py-3 text-xs sm:text-sm font-mono font-bold text-foreground"
        >
          <Loader2 className="h-4 w-4 animate-spin text-[#00c5ff] shrink-0" />
          <span>Translating legal guidance while keeping statutory section numbers exact…</span>
        </div>
      )}

      {translateError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-amber-500/50 bg-amber-500/10 px-4 py-3 text-xs sm:text-sm text-foreground"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-amber-500 shrink-0" />
            <span>{translateError}</span>
          </div>
          <button
            type="button"
            onClick={() => setTranslateError(null)}
            className="font-mono text-xs font-bold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {(data.original_query || scenario) && (
        <motion.div
          variants={item}
          className="relative rounded-xl border-2 border-border bg-card/90 backdrop-blur-sm p-4 sm:p-5 shadow-sm overflow-hidden"
        >
          <span className="canvas-handle -top-1.5 -left-1.5" />
          <span className="canvas-handle -top-1.5 -right-1.5" />
          <span className="canvas-handle -bottom-1.5 -left-1.5" />
          <span className="canvas-handle -bottom-1.5 -right-1.5" />

          <div className="flex flex-wrap items-center justify-between gap-2 mb-2 pb-2 border-b border-border/60">
            <div className="flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded bg-primary/10 text-primary">
                <FileText className="h-3.5 w-3.5" />
              </span>
              <span className="font-mono text-xs font-black uppercase tracking-wider text-muted-foreground">
                YOUR REPORTED SITUATION
              </span>
            </div>
            <div className="flex items-center gap-2">
              {onEdit && (
                <button
                  type="button"
                  onClick={onEdit}
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-mono font-bold bg-primary/10 hover:bg-primary hover:text-primary-foreground text-primary border border-primary/30 transition-colors shadow-xs"
                  title="Edit your submitted scenario"
                >
                  <Pencil className="h-3 w-3" />
                  <span>EDIT</span>
                </button>
              )}
              <span className="font-mono text-[10px] font-bold text-muted-foreground uppercase px-2 py-0.5 rounded bg-muted/60">
                {displayLang === "en" ? "ENGLISH OUTPUT" : displayLang === "hi" ? "हिन्दी" : "ಕನ್ನಡ"}
              </span>
            </div>
          </div>

          <p className="text-sm sm:text-base font-medium text-foreground leading-relaxed italic select-text whitespace-pre-wrap">
            "{data.original_query || scenario}"
          </p>

          {showUnderstoodNote && (
            <details className="mt-3 rounded-lg border border-border/70 bg-muted/30 px-3 py-2 text-xs">
              <summary className="flex cursor-pointer items-center gap-1.5 font-mono font-semibold text-muted-foreground hover:text-foreground list-none">
                <Languages className="h-3.5 w-3.5 text-[#00c5ff] shrink-0" />
                <span>We understood (English query used for legal matching)</span>
                <ChevronDown className="h-3.5 w-3.5 ml-auto" />
              </summary>
              <p className="mt-2 pt-2 border-t border-border/50 text-foreground/90 leading-relaxed select-text">
                "{data.normalized_query_en}"
              </p>
            </details>
          )}
        </motion.div>
      )}

      {isUnknownScenario ? (
        <>
          <motion.div variants={item}>
            <UnknownScenarioFallbackCard
              fallbackMessage={activeData.fallback_message || activeData.clarification_question}
              onReset={onReset}
              onEdit={onEdit}
              onSelectExample={onSelectExample}
            />
          </motion.div>
          <motion.div variants={item}>
            <MandatoryDisclaimer text={activeData.disclaimer} />
          </motion.div>
        </>
      ) : (
        <>
          {(activeData.low_confidence_warning || activeData.needs_clarification) && (
            <motion.div variants={item}>
              <LowConfidenceBanner clarificationQuestion={activeData.clarification_question} />
            </motion.div>
          )}

          {/* Everyday Driver Quick Summary Card */}
          <motion.section
            variants={item}
            aria-label="Quick driver summary"
            className="rounded-xl border-2 border-black dark:border-[#00c5ff]/70 bg-card p-5 sm:p-6 shadow-sm space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-3">
              <div className="flex items-center gap-2">
                <span className="p-1.5 rounded-md bg-[#00c5ff] text-black">
                  <Scale className="h-4 w-4 stroke-[2.5]" />
                </span>
                <h3 className="font-mono text-xs sm:text-sm font-black uppercase tracking-wider text-foreground">
                  QUICK LEGAL GUIDANCE
                </h3>
              </div>
              {driverSummary.exact_law_sections.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {driverSummary.exact_law_sections.slice(0, 3).map((sec, i) => (
                    <span
                      key={`${sec.section}-${i}`}
                      className="inline-flex items-center rounded-md border border-border bg-muted px-2 py-0.5 font-mono text-[11px] font-bold text-foreground"
                    >
                      {sec.act} — {sec.section}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {driverSummary.short_direct_answer && (
              <div>
                <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  SHORT DIRECT ANSWER
                </p>
                <p className="mt-1 text-sm sm:text-base font-semibold leading-relaxed text-foreground">
                  {driverSummary.short_direct_answer}
                </p>
              </div>
            )}

            {driverSummary.what_to_do.length > 0 && (
              <div>
                <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-2">
                  WHAT YOU NEED TO KNOW / DO
                </p>
                <ul className="space-y-2">
                  {driverSummary.what_to_do.map((step, idx) => (
                    <li key={idx} className="flex items-start gap-2.5 text-xs sm:text-sm text-foreground leading-relaxed">
                      <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
                      <span>{step}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {driverSummary.your_rights.length > 0 && (
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3.5">
                <div className="flex items-center gap-1.5 font-mono text-[11px] font-black uppercase tracking-wider text-emerald-800 dark:text-emerald-300 mb-1.5">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>YOUR RIGHTS &amp; KEY CONDITIONS</span>
                </div>
                <ul className="space-y-1 text-xs sm:text-sm text-foreground/90">
                  {driverSummary.your_rights.map((right, idx) => (
                    <li key={idx}>• {right}</li>
                  ))}
                </ul>
              </div>
            )}
          </motion.section>

          <motion.div
            variants={item}
            className={hasIssue ? "grid gap-4 sm:gap-5 md:grid-cols-2" : "grid gap-4 sm:gap-5"}
          >
            <DomainResultCard domain={activeData.analysis.domain} />
            {hasIssue && (
              <IssueResultCard
                issue={issue}
                signals={activeData.analysis.scenario_signals}
              />
            )}
          </motion.div>

          <motion.div variants={item} className="flex items-center gap-3 px-1 pt-2">
            <span className="shrink-0 font-mono text-xs sm:text-sm font-black uppercase tracking-wider text-foreground">
              {hasProvisions ? "APPLICABLE STATUTORY PROVISIONS" : "LEGAL INFORMATION"}
            </span>
            <span aria-hidden className="h-0.5 flex-1 bg-border" />
          </motion.div>

          {hasProvisions ? (
            activeData.legal_provisions.map((p, i) => (
              <motion.div key={`${p.act_id}-${p.section}-${i}`} variants={item}>
                <ProvisionCard provision={p} index={i} />
              </motion.div>
            ))
          ) : (
            <motion.div variants={item}>
              <NoVerifiedProvisionState />
            </motion.div>
          )}

          {activeData.action_steps?.length > 0 && (
            <motion.div variants={item}>
              <ActionSteps steps={activeData.action_steps} />
            </motion.div>
          )}

          {activeData.portals?.length > 0 && (
            <motion.div variants={item}>
              <PortalList portals={activeData.portals} />
            </motion.div>
          )}

          <motion.div variants={item}>
            <MandatoryDisclaimer text={activeData.disclaimer} />
          </motion.div>
        </>
      )}
    </motion.div>
  );
}
