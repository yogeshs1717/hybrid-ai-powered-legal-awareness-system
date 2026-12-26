import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  Loader2,
  RefreshCw,
  Scale,
  X,
} from "lucide-react";
import { compareWithLlm, fetchLlmProviders } from "@/lib/api";
import type {
  LlmCompareResponse,
  LlmLanguage,
  LlmProviderId,
  LlmProviderInfo,
} from "@/types/contract";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const PROVIDERS_META: Array<{
  id: LlmProviderId;
  name: string;
  defaultModel: string;
  tooltip: string;
}> = [
  {
    id: "gemini",
    name: "Gemini",
    defaultModel: "gemini-3.5-flash-lite",
    tooltip: "Compare with Gemini",
  },
  {
    id: "openai",
    name: "ChatGPT",
    defaultModel: "gpt-6-luna",
    tooltip: "Compare with ChatGPT",
  },
  {
    id: "anthropic",
    name: "Claude",
    defaultModel: "claude-haiku-5-5",
    tooltip: "Compare with Claude",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    defaultModel: "openrouter/free",
    tooltip: "Compare with OpenRouter",
  },
];

function ProviderIcon({
  provider,
  className = "h-4 w-4",
}: {
  provider: LlmProviderId;
  className?: string;
}) {
  if (provider === "gemini") {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M12 2C12.8 7.2 16.8 11.2 22 12C16.8 12.8 12.8 16.8 12 22C11.2 16.8 7.2 12.8 2 12C7.2 11.2 11.2 7.2 12 2Z"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (provider === "openai") {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M12 3.2L19.6 7.6V16.4L12 20.8L4.4 16.4V7.6L12 3.2Z"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <circle cx="12" cy="12" r="2.6" stroke="currentColor" strokeWidth="1.8" />
      </svg>
    );
  }
  if (provider === "openrouter") {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <circle cx="6" cy="12" r="2.3" stroke="currentColor" strokeWidth="1.8" />
        <circle cx="18" cy="6.5" r="2.3" stroke="currentColor" strokeWidth="1.8" />
        <circle cx="18" cy="17.5" r="2.3" stroke="currentColor" strokeWidth="1.8" />
        <path
          d="M8.1 11L15.8 7.4M8.1 13L15.8 16.6"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M12 3V21M4.2 7.5L19.8 16.5M19.8 7.5L4.2 16.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function renderInlineMarkdown(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1 py-0.5 rounded bg-muted font-mono text-[11px] text-foreground"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function MinimalMarkdown({ content }: { content: string }) {
  const lines = content.split(/\r?\n/);
  return (
    <div className="space-y-2 text-[13px] leading-relaxed text-foreground/90 select-text">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) return <div key={idx} className="h-1" />;

        if (/^#{1,4}\s+/.test(line)) {
          return (
            <h4
              key={idx}
              className="pt-2 first:pt-0 font-mono text-[11px] font-bold uppercase tracking-wider text-foreground border-b border-border/50 pb-1"
            >
              {renderInlineMarkdown(line.replace(/^#{1,4}\s+/, ""))}
            </h4>
          );
        }

        if (/^[-*•]\s+/.test(line)) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="mt-2 h-1 w-1 rounded-full bg-foreground/60 shrink-0" />
              <span>{renderInlineMarkdown(line.replace(/^[-*•]\s+/, ""))}</span>
            </div>
          );
        }

        const numbered = line.match(/^(\d+[.)])\s+(.*)$/);
        if (numbered) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="font-mono text-[11px] font-semibold text-muted-foreground mt-0.5 shrink-0">
                {numbered[1]}
              </span>
              <span>{renderInlineMarkdown(numbered[2])}</span>
            </div>
          );
        }

        return <p key={idx}>{renderInlineMarkdown(line)}</p>;
      })}
    </div>
  );
}

function makeCacheKey(query: string, provider: LlmProviderId, language: LlmLanguage) {
  return `${query}::${provider}::${language}`;
}

export function LlmComparisonRail({
  isOpen,
  activeProvider,
  onSelectProvider,
}: {
  isOpen: boolean;
  activeProvider: LlmProviderId;
  onSelectProvider: (provider: LlmProviderId) => void;
}) {
  return (
    <nav
      data-no-translate="true"
      aria-label="LLM Comparison Rail"
      className="fixed right-2.5 sm:right-3.5 top-1/2 -translate-y-1/2 z-40 flex flex-col items-center gap-1.5 rounded-xl border border-border bg-background/95 backdrop-blur-sm p-1.5 shadow-sm"
    >
      <span className="px-1 pt-0.5 pb-1 text-[9px] font-mono font-bold uppercase tracking-widest text-muted-foreground border-b border-border/60 w-full text-center">
        LLM
      </span>
      {PROVIDERS_META.map((item) => {
        const isActive = isOpen && activeProvider === item.id;
        return (
          <Tooltip key={item.id}>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => onSelectProvider(item.id)}
                aria-label={item.tooltip}
                aria-pressed={isActive}
                className={cn(
                  "h-9 w-9 rounded-lg flex items-center justify-center transition-colors",
                  isActive
                    ? "bg-foreground text-background"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/70",
                )}
              >
                <ProviderIcon provider={item.id} className="h-4 w-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent
              side="left"
              className="bg-popover text-popover-foreground border border-border font-mono text-[11px] font-medium shadow-sm"
            >
              {item.tooltip}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </nav>
  );
}

export function LlmComparisonDrawer({
  isOpen,
  activeProvider,
  query,
  language,
  onSelectProvider,
  onClose,
}: {
  isOpen: boolean;
  activeProvider: LlmProviderId;
  query: string;
  language: LlmLanguage;
  onSelectProvider: (provider: LlmProviderId) => void;
  onClose: () => void;
}) {
  const [providerInfos, setProviderInfos] = useState<Record<LlmProviderId, LlmProviderInfo | undefined>>({
    gemini: undefined,
    openai: undefined,
    anthropic: undefined,
    openrouter: undefined,
  });
  const [cache, setCache] = useState<Record<string, LlmCompareResponse>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loadingKeys, setLoadingKeys] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const inFlightRef = useRef<Set<string>>(new Set());

  const trimmedQuery = query.trim();
  const hasAnalyzedSituation = trimmedQuery.length > 0;
  const activeQueryRef = useRef(trimmedQuery);
  activeQueryRef.current = trimmedQuery;

  // Fetch configured model IDs once for header metadata.
  useEffect(() => {
    const controller = new AbortController();
    fetchLlmProviders(controller.signal)
      .then((list) => {
        const next: Record<LlmProviderId, LlmProviderInfo | undefined> = {
          gemini: undefined,
          openai: undefined,
          anthropic: undefined,
          openrouter: undefined,
        };
        for (const item of list) {
          next[item.provider] = item;
        }
        setProviderInfos(next);
      })
      .catch(() => {
        /* fallback to defaults */
      });
    return () => controller.abort();
  }, []);

  // Clear cache automatically when a new situation is submitted or reset.
  useEffect(() => {
    setCache({});
    setErrors({});
    setLoadingKeys({});
    setCopiedKey(null);
    inFlightRef.current.clear();
  }, [trimmedQuery]);

  const fetchForKey = useCallback(
    async (provider: LlmProviderId, q: string, lang: LlmLanguage, force = false) => {
      const key = makeCacheKey(q, provider, lang);
      if (!force && (inFlightRef.current.has(key) || cache[key] || errors[key])) {
        return;
      }

      inFlightRef.current.add(key);
      setLoadingKeys((prev) => ({ ...prev, [key]: true }));
      setErrors((prev) => {
        if (!prev[key]) return prev;
        const copy = { ...prev };
        delete copy[key];
        return copy;
      });

      try {
        const data = await compareWithLlm({ provider, query: q, language: lang });
        if (activeQueryRef.current !== q) return;
        setCache((prev) => ({ ...prev, [key]: data }));
      } catch (err) {
        if (activeQueryRef.current !== q) return;
        setErrors((prev) => ({
          ...prev,
          [key]: (err as Error).message || "Failed to fetch comparison.",
        }));
      } finally {
        inFlightRef.current.delete(key);
        setLoadingKeys((prev) => ({ ...prev, [key]: false }));
      }
    },
    [cache, errors],
  );

  // Trigger comparison automatically when drawer opens or tab/language changes.
  useEffect(() => {
    if (!isOpen || !hasAnalyzedSituation) return;
    void fetchForKey(activeProvider, trimmedQuery, language);
  }, [isOpen, hasAnalyzedSituation, activeProvider, trimmedQuery, language, fetchForKey]);

  const activeMeta = useMemo(
    () => PROVIDERS_META.find((p) => p.id === activeProvider) || PROVIDERS_META[0],
    [activeProvider],
  );
  const activeKey = hasAnalyzedSituation
    ? makeCacheKey(trimmedQuery, activeProvider, language)
    : "";
  const activeResponse = activeKey ? cache[activeKey] : undefined;
  const activeError = activeKey ? errors[activeKey] : undefined;
  const isLoading = activeKey ? Boolean(loadingKeys[activeKey]) : false;
  const activeModel =
    activeResponse?.model || providerInfos[activeProvider]?.model || activeMeta.defaultModel;

  const handleCopy = async () => {
    if (!activeResponse?.response || !activeKey) return;
    try {
      await navigator.clipboard.writeText(activeResponse.response);
      setCopiedKey(activeKey);
      window.setTimeout(
        () => setCopiedKey((cur) => (cur === activeKey ? null : cur)),
        1500,
      );
    } catch {
      /* ignore clipboard failures */
    }
  };

  if (!isOpen) return null;

  const panelContent = (
    <div className="flex h-full flex-col bg-card text-card-foreground">
      {/* Minimal Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-border">
        <div className="min-w-0">
          <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
            LLM Comparison
          </h3>
          <p className="text-[11px] text-muted-foreground truncate">
            Side-by-side on exact input
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close comparison drawer"
          className="h-7 w-7 inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Subtle Top Tab Strip */}
      <div
        role="tablist"
        aria-label="Select LLM provider"
        className="grid grid-cols-4 border-b border-border bg-muted/20 px-1.5 pt-1.5"
      >
        {PROVIDERS_META.map((tab) => {
          const selected = activeProvider === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              type="button"
              aria-selected={selected}
              onClick={() => onSelectProvider(tab.id)}
              className={cn(
                "flex items-center justify-center gap-1 pb-2 pt-1.5 px-1 text-[11px] font-mono font-semibold border-b-2 transition-colors min-w-0",
                selected
                  ? "border-foreground text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              <ProviderIcon provider={tab.id} className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{tab.name}</span>
            </button>
          );
        })}
      </div>

      {/* Body */}
      {!hasAnalyzedSituation ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3">
          <Scale className="h-5 w-5 text-muted-foreground" />
          <p className="text-xs sm:text-sm text-muted-foreground max-w-[240px] leading-relaxed">
            Analyze a situation first to compare responses across LLMs.
          </p>
        </div>
      ) : (
        <>
          {/* Provider / Model / Latency strip */}
          <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-border/70">
            <div className="flex items-center gap-2 min-w-0">
              <ProviderIcon
                provider={activeProvider}
                className="h-3.5 w-3.5 text-foreground shrink-0"
              />
              <span className="text-xs font-semibold text-foreground truncate">
                {activeMeta.name}
              </span>
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground truncate">
                {activeModel}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {activeResponse && (
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-border text-muted-foreground tabular-nums">
                  {activeResponse.latencyMs} ms
                </span>
              )}
              {activeResponse && (
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  aria-label="Copy LLM response"
                  className="h-6 w-6 inline-flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                  title="Copy response"
                >
                  {copiedKey === activeKey ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
              <button
                type="button"
                disabled={isLoading}
                onClick={() => void fetchForKey(activeProvider, trimmedQuery, language, true)}
                aria-label={`Refresh ${activeMeta.name} response`}
                className="h-6 w-6 inline-flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-40 transition-colors"
                title="Refresh response"
              >
                <RefreshCw className={cn("h-3.5 w-3.5", isLoading && "animate-spin")} />
              </button>
            </div>
          </div>

          {/* Scrollable Response Content */}
          <div className="flex-1 overflow-y-auto p-4 lg:max-h-[calc(100vh-14rem)]">
            {isLoading ? (
              <div className="space-y-3 py-2" aria-busy="true" aria-live="polite">
                <div className="flex items-center gap-2 text-xs font-mono text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Querying {activeMeta.name}…</span>
                </div>
                <div className="space-y-2 animate-pulse pt-2">
                  <div className="h-3 w-24 rounded bg-muted" />
                  <div className="h-3 w-full rounded bg-muted/70" />
                  <div className="h-3 w-5/6 rounded bg-muted/70" />
                  <div className="h-3 w-32 rounded bg-muted mt-4" />
                  <div className="h-3 w-full rounded bg-muted/70" />
                  <div className="h-3 w-4/5 rounded bg-muted/70" />
                </div>
              </div>
            ) : activeError ? (
              <div className="rounded-lg border border-border bg-muted/30 p-3.5 space-y-2.5">
                <div className="flex items-start gap-2 text-xs text-foreground leading-relaxed">
                  <AlertCircle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
                  <span>{activeError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void fetchForKey(activeProvider, trimmedQuery, language, true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-border bg-background hover:bg-muted font-mono text-[11px] font-semibold text-foreground transition-colors"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Retry</span>
                </button>
              </div>
            ) : activeResponse ? (
              <MinimalMarkdown content={activeResponse.response} />
            ) : null}
          </div>
        </>
      )}
    </div>
  );

  return (
    <div data-no-translate="true">
      {/* Desktop docked panel */}
      <aside
        aria-label="LLM comparison panel"
        className="hidden lg:block lg:sticky lg:top-24 rounded-xl border border-border bg-card shadow-sm overflow-hidden"
      >
        {panelContent}
      </aside>

      {/* Mobile / narrow slide-over drawer */}
      <div className="lg:hidden fixed inset-0 z-50 flex justify-end">
        <div
          aria-hidden="true"
          onClick={onClose}
          className="fixed inset-0 bg-black/30 backdrop-blur-[1px]"
        />
        <aside
          aria-label="LLM comparison drawer"
          className="relative z-10 h-full w-full max-w-sm border-l border-border bg-card shadow-xl"
        >
          {panelContent}
        </aside>
      </div>
    </div>
  );
}
