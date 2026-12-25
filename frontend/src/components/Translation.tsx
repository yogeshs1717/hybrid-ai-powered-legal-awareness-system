import { useEffect, useState, useRef, useCallback } from "react";
import { Globe, Check, ChevronDown, Loader2 } from "lucide-react";
import { useLocation } from "react-router-dom";

export type LangCode = "en" | "hi" | "kn";

export interface LanguageOption {
  code: LangCode;
  name: string;
  native: string;
}

export const LANGUAGES: LanguageOption[] = [
  { code: "en", name: "English", native: "English" },
  { code: "hi", name: "Hindi", native: "हिन्दी" },
  { code: "kn", name: "Kannada", native: "ಕನ್ನಡ" },
];

// Pristine English cache & node mappings
const translationCache = new Map<string, string>();
const originalTextMap = new WeakMap<Text, string>();
const appliedTextMap = new WeakMap<Text, { lang: LangCode; trimmed: string }>();
const originalAttrMap = new WeakMap<Element, Map<string, string>>();
const appliedAttrMap = new WeakMap<Element, Map<string, { lang: LangCode; value: string }>>();

const TRANSLATABLE_ATTRS = ["placeholder", "title", "aria-label"] as const;
const SKIP_TAGS = new Set([
  "script",
  "style",
  "noscript",
  "svg",
  "path",
  "code",
  "pre",
  "textarea",
  "input",
  "select",
  "option",
]);

let activeLang: LangCode = "en";
let translationEpoch = 0;
let isMutatingDom = false;
let domObserver: MutationObserver | null = null;
let observerTimer: number | null = null;
let pendingTranslation: Promise<void> | null = null;

function isSkippableText(val: string): boolean {
  const trimmed = val.trim();
  return !trimmed || trimmed.length < 2 || /^[\d\s.,:;!?()[\]{}<>\-_/\\|@#$%^&*+=~`'"]+$/.test(trimmed);
}

/**
 * Remove any legacy Google Translate cookies across host/path variants so
 * external widget state can never linger or re-trigger.
 */
function clearAllGoogleCookies() {
  if (typeof document === "undefined") return;
  const domain = window.location.hostname;
  const domainVariants = [
    "",
    domain,
    `.${domain}`,
    domain.replace(/^www\./, ""),
    `.${domain.replace(/^www\./, "")}`,
  ];
  const pathVariants = ["/", window.location.pathname];
  for (const d of domainVariants) {
    for (const p of pathVariants) {
      const dStr = d ? `; domain=${d}` : "";
      document.cookie = `googtrans=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=${p}${dStr}`;
      document.cookie = `googtrans=; max-age=0; path=${p}${dStr}`;
    }
  }
}

function isExcludedElement(el: Element | null): boolean {
  if (!el) return true;
  if (el.closest("[data-no-translate], [data-language-selector], .notranslate")) {
    return true;
  }
  return false;
}

/**
 * Collect all visible text nodes in the DOM, skipping scripts, styles, SVGs,
 * form inputs, and marked no-translate regions.
 */
function getTranslatableTextNodes(root: Node): Text[] {
  const results: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      const tag = parent.tagName.toLowerCase();
      if (SKIP_TAGS.has(tag) || isExcludedElement(parent)) {
        return NodeFilter.FILTER_REJECT;
      }
      const val = node.nodeValue || "";
      if (isSkippableText(val)) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  let current: Node | null;
  while ((current = walker.nextNode())) {
    results.push(current as Text);
  }
  return results;
}

/**
 * Collect elements with translatable UI attributes (placeholder, title, aria-label).
 */
function getTranslatableAttrElements(root: Element): Element[] {
  const selector = TRANSLATABLE_ATTRS.map((a) => `[${a}]`).join(",");
  const candidates = Array.from(root.querySelectorAll(selector));
  return candidates.filter((el) => !isExcludedElement(el));
}

function syncNodeSourceAndApplyCache(
  node: Text,
  target: LangCode,
  neededSet: Set<string>,
): void {
  const currentFull = node.nodeValue || "";
  const currentTrimmed = currentFull.trim();
  let applied = appliedTextMap.get(node);

  // If React updated this text node independently, update its pristine English source.
  if (!applied || currentTrimmed !== applied.trimmed) {
    originalTextMap.set(node, currentFull);
    appliedTextMap.delete(node);
    applied = undefined;
  }

  const englishFull = originalTextMap.get(node) ?? currentFull;
  const englishTrimmed = englishFull.trim();
  if (!englishTrimmed || isSkippableText(englishTrimmed)) return;

  if (applied && applied.lang === target && currentTrimmed === applied.trimmed) {
    return;
  }

  const cacheKey = `${target}:${englishTrimmed}`;
  const cached = translationCache.get(cacheKey);
  if (cached) {
    node.nodeValue = englishFull.replace(englishTrimmed, cached);
    appliedTextMap.set(node, { lang: target, trimmed: cached });
  } else {
    neededSet.add(englishTrimmed);
  }
}

function syncAttrSourceAndApplyCache(
  el: Element,
  attr: string,
  target: LangCode,
  neededSet: Set<string>,
): void {
  const currentVal = el.getAttribute(attr);
  if (!currentVal || isSkippableText(currentVal)) return;
  const currentTrimmed = currentVal.trim();

  let origMap = originalAttrMap.get(el);
  if (!origMap) {
    origMap = new Map();
    originalAttrMap.set(el, origMap);
  }
  let appMap = appliedAttrMap.get(el);
  if (!appMap) {
    appMap = new Map();
    appliedAttrMap.set(el, appMap);
  }

  const applied = appMap.get(attr);
  if (!applied || currentTrimmed !== applied.value) {
    origMap.set(attr, currentVal);
    appMap.delete(attr);
  }

  const englishVal = origMap.get(attr) ?? currentVal;
  const englishTrimmed = englishVal.trim();
  if (!englishTrimmed || isSkippableText(englishTrimmed)) return;

  if (applied && applied.lang === target && currentTrimmed === applied.value) {
    return;
  }

  const cached = translationCache.get(`${target}:${englishTrimmed}`);
  if (cached) {
    el.setAttribute(attr, englishVal.replace(englishTrimmed, cached));
    appMap.set(attr, { lang: target, value: cached });
  } else {
    neededSet.add(englishTrimmed);
  }
}

function runWithObserverPaused(fn: () => void) {
  isMutatingDom = true;
  try {
    fn();
  } finally {
    isMutatingDom = false;
  }
}

function stopDomObserver() {
  if (observerTimer !== null) {
    window.clearTimeout(observerTimer);
    observerTimer = null;
  }
  if (domObserver) {
    domObserver.disconnect();
    domObserver = null;
  }
}

function startDomObserver(lang: LangCode) {
  if (typeof document === "undefined" || !document.body) return;
  stopDomObserver();
  if (lang === "en") return;

  domObserver = new MutationObserver(() => {
    if (isMutatingDom || activeLang === "en") return;
    if (observerTimer !== null) {
      window.clearTimeout(observerTimer);
    }
    observerTimer = window.setTimeout(() => {
      observerTimer = null;
      if (activeLang !== "en") {
        void translateDom(activeLang);
      }
    }, 60);
  });

  domObserver.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });
}

/**
 * Reverts all translated DOM text nodes and attributes back to their pristine English originals.
 */
export function revertDomToEnglish(): void {
  clearAllGoogleCookies();
  stopDomObserver();
  if (typeof document === "undefined" || !document.body) return;

  document.documentElement.lang = "en";

  runWithObserverPaused(() => {
    try {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let curr: Node | null;
      while ((curr = walker.nextNode())) {
        const textNode = curr as Text;
        const applied = appliedTextMap.get(textNode);
        if (!applied) continue;
        const currentTrimmed = (textNode.nodeValue || "").trim();
        const englishFull = originalTextMap.get(textNode);
        if (englishFull !== undefined && currentTrimmed === applied.trimmed) {
          textNode.nodeValue = englishFull;
        }
        appliedTextMap.delete(textNode);
      }
    } catch {
      // ignore
    }

    try {
      const elements = getTranslatableAttrElements(document.body);
      for (const el of elements) {
        const appMap = appliedAttrMap.get(el);
        const origMap = originalAttrMap.get(el);
        if (!appMap || !origMap) continue;
        for (const attr of TRANSLATABLE_ATTRS) {
          const applied = appMap.get(attr);
          if (!applied) continue;
          const currentTrimmed = (el.getAttribute(attr) || "").trim();
          const englishVal = origMap.get(attr);
          if (englishVal !== undefined && currentTrimmed === applied.value) {
            el.setAttribute(attr, englishVal);
          }
          appMap.delete(attr);
        }
      }
    } catch {
      // ignore
    }
  });
}

/**
 * Translate all DOM text nodes and UI attributes to target language using backend /api/translate.
 */
export async function translateDom(target: LangCode): Promise<void> {
  if (typeof document === "undefined" || !document.body) return;
  if (target === "en") {
    revertDomToEnglish();
    return;
  }

  const run = async () => {
    const epoch = translationEpoch;
    if (activeLang !== target) return;

    const textNodes = getTranslatableTextNodes(document.body);
    const attrElements = getTranslatableAttrElements(document.body);
    if (!textNodes.length && !attrElements.length) return;

    const neededSet = new Set<string>();
    runWithObserverPaused(() => {
      for (const node of textNodes) {
        syncNodeSourceAndApplyCache(node, target, neededSet);
      }
      for (const el of attrElements) {
        for (const attr of TRANSLATABLE_ATTRS) {
          syncAttrSourceAndApplyCache(el, attr, target, neededSet);
        }
      }
    });

    const neededTexts = Array.from(neededSet);
    if (!neededTexts.length) return;

    const CHUNK_SIZE = 25;
    try {
      for (let i = 0; i < neededTexts.length; i += CHUNK_SIZE) {
        if (epoch !== translationEpoch || activeLang !== target) return;

        const chunk = neededTexts.slice(i, i + CHUNK_SIZE);
        const res = await fetch("/api/translate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ texts: chunk, target, source: "en" }),
        });

        if (epoch !== translationEpoch || activeLang !== target) return;

        if (res.ok) {
          const data = await res.json();
          const translations: string[] = Array.isArray(data.translated) ? data.translated : [];
          chunk.forEach((origText, idx) => {
            const translatedText =
              typeof translations[idx] === "string" && translations[idx].trim()
                ? translations[idx].trim()
                : origText;
            translationCache.set(`${target}:${origText}`, translatedText);
          });
        }
      }

      if (epoch !== translationEpoch || activeLang !== target) return;

      // Re-scan current DOM nodes to apply newly cached translations cleanly
      const freshNodes = getTranslatableTextNodes(document.body);
      const freshAttrEls = getTranslatableAttrElements(document.body);
      const dummyNeeded = new Set<string>();
      runWithObserverPaused(() => {
        for (const node of freshNodes) {
          syncNodeSourceAndApplyCache(node, target, dummyNeeded);
        }
        for (const el of freshAttrEls) {
          for (const attr of TRANSLATABLE_ATTRS) {
            syncAttrSourceAndApplyCache(el, attr, target, dummyNeeded);
          }
        }
      });
    } catch (err) {
      console.warn("DOM translation failed:", err);
    }
  };

  const chained = (pendingTranslation ?? Promise.resolve()).then(run, run);
  pendingTranslation = chained.finally(() => {
    if (pendingTranslation === chained) {
      pendingTranslation = null;
    }
  });
  return pendingTranslation;
}

/**
 * Programmatically switch the global app language and notify all components.
 */
export async function setAppLanguage(lang: LangCode): Promise<void> {
  translationEpoch += 1;
  activeLang = lang;

  try {
    localStorage.setItem("legallens_lang", lang);
  } catch {
    // ignore
  }

  window.dispatchEvent(new CustomEvent("legallens:langchange", { detail: lang }));

  if (lang === "en") {
    revertDomToEnglish();
    return;
  }

  if (typeof document !== "undefined") {
    document.documentElement.lang = lang;
  }
  startDomObserver(lang);
  await translateDom(lang);
}

/**
 * Core Language Dropdown Component for the Navbar.
 */
export function LanguageDropdown({ className = "" }: { className?: string }) {
  const [currentLang, setCurrentLang] = useState<LangCode>("en");
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const currentLangRef = useRef<LangCode>("en");
  currentLangRef.current = currentLang;

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  // Sync with global legallens:langchange events
  useEffect(() => {
    const onLangChange = (e: Event) => {
      const lang = (e as CustomEvent<LangCode>).detail;
      if (lang && lang !== currentLangRef.current) {
        setCurrentLang(lang);
      }
    };
    window.addEventListener("legallens:langchange", onLangChange);
    return () => window.removeEventListener("legallens:langchange", onLangChange);
  }, []);

  // Handle language change from dropdown
  const changeLanguage = useCallback(async (lang: LangCode) => {
    setIsOpen(false);
    if (lang === currentLangRef.current) return;
    setCurrentLang(lang);
    setIsLoading(true);
    try {
      await setAppLanguage(lang);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Initialize and load saved language once on mount
  useEffect(() => {
    clearAllGoogleCookies();
    let saved: LangCode | null = null;
    try {
      const raw = localStorage.getItem("legallens_lang");
      if (raw === "en" || raw === "hi" || raw === "kn") {
        saved = raw;
      }
    } catch {
      // ignore
    }

    if (saved === "hi" || saved === "kn") {
      setCurrentLang(saved);
      activeLang = saved;
      document.documentElement.lang = saved;
      startDomObserver(saved);
      setIsLoading(true);
      void translateDom(saved).finally(() => setIsLoading(false));
    } else {
      setCurrentLang("en");
      activeLang = "en";
      document.documentElement.lang = "en";
      stopDomObserver();
    }

    return () => {
      stopDomObserver();
    };
  }, []);

  // Re-translate whenever the user navigates between routes
  useEffect(() => {
    if (currentLangRef.current !== "en") {
      const timer = window.setTimeout(() => {
        if (activeLang !== "en") {
          void translateDom(activeLang);
        }
      }, 80);
      return () => window.clearTimeout(timer);
    }
  }, [location.pathname]);

  const activeOption = LANGUAGES.find((l) => l.code === currentLang) || LANGUAGES[0];

  return (
    <div
      ref={dropdownRef}
      data-no-translate="true"
      data-language-selector="true"
      className={`notranslate relative inline-block text-left ${className}`}
    >
      {/* Language Trigger Button in Navbar */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full border border-border bg-card/60 hover:bg-muted/80 text-xs font-medium text-foreground transition-all duration-200 select-none cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        {isLoading ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" />
        ) : (
          <Globe className="w-3.5 h-3.5 text-primary" />
        )}
        <span>{activeOption.native}</span>
        <ChevronDown
          className={`w-3 h-3 text-muted-foreground transition-transform duration-200 ${
            isOpen ? "rotate-180" : ""
          }`}
        />
      </button>

      {/* Dropdown Menu (opens downward directly beneath the button) */}
      {isOpen && (
        <div
          role="listbox"
          aria-label="Select Language"
          className="absolute top-full mt-2 right-0 w-36 rounded-xl border border-border bg-card shadow-xl backdrop-blur-xl p-1 z-50 animate-in fade-in zoom-in-95 duration-100"
        >
          <div className="space-y-0.5">
            {LANGUAGES.map((lang) => {
              const isSelected = lang.code === currentLang;
              return (
                <button
                  key={lang.code}
                  role="option"
                  aria-selected={isSelected}
                  type="button"
                  onClick={() => void changeLanguage(lang.code)}
                  className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    isSelected
                      ? "bg-primary text-primary-foreground font-semibold"
                      : "text-foreground hover:bg-muted"
                  }`}
                >
                  <span>{lang.native}</span>
                  {isSelected && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// Export default Translation component for backward compatibility in App.tsx
export function Translation() {
  return null;
}
