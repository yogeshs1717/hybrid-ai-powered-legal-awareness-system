import type { AnalyzeResponse } from "./types.ts";

const translationCache = new Map<string, string>();
const MAX_CACHE_SIZE = 2000;

function getCacheKey(text: string, targetLang: string, sourceLang?: string): string {
  return `${sourceLang || "auto"}:${targetLang}:${text}`;
}

function setCache(key: string, val: string): void {
  if (translationCache.size >= MAX_CACHE_SIZE) {
    const firstKey = translationCache.keys().next().value;
    if (firstKey) translationCache.delete(firstKey);
  }
  translationCache.set(key, val);
}

const KANGLISH_HINT_RE = /\b(nanna|namma|nanage|nimage|duddu|hana|aagide|agide|madiddare|madidru|illade|kottilla|sambala|gaadi|vanchane|badige|thevani|oppanda|kelasa)\b/i;
const HINGLISH_HINT_RE = /\b(mera|mere|meri|mujhe|bina|paise|rupaye|kat\s+gaye|nahi|nahin|dhokha|tankhwah|gaadi|chalann|jurmana|kiraya|samjhauta|kaat\s+diya|rok\s+li)\b/i;

export function detectScript(text: string): "en" | "kn" | "hi" {
  if (typeof text !== "string") return "en";
  if (/[\u0C80-\u0CFF]/.test(text)) {
    return "kn"; // Kannada
  }
  if (/[\u0900-\u097F]/.test(text)) {
    return "hi"; // Hindi (Devanagari)
  }
  if (KANGLISH_HINT_RE.test(text)) {
    return "kn";
  }
  if (HINGLISH_HINT_RE.test(text)) {
    return "hi";
  }
  return "en";
}

const PROTECTED_LEGAL_ENTITY_RE =
  /\b(?:Sections?\s+\d+[A-Za-z0-9()_/-]*(?:\s*(?:and|,|&)\s*\d+[A-Za-z0-9()_/-]*)*|Rules?\s+\d+[A-Za-z0-9()_/-]*|Articles?\s+\d+[A-Za-z0-9()_-]*|Motor Vehicles Act(?:,\s*1988)?|Central Motor Vehicles Rules(?:,\s*1989)?|Bharatiya Nyaya Sanhita(?:,\s*2023)?|Information Technology Act(?:,\s*2000)?|Consumer Protection Act(?:,\s*2019)?|DigiLocker|mParivahan|MoRTH|Parivahan|Vahan|e-Challan|OTP|UPI|PUC|RC|DL)\b/g;

function protectLegalEntities(text: string): { masked: string; placeholders: string[] } {
  const placeholders: string[] = [];
  const masked = text.replace(PROTECTED_LEGAL_ENTITY_RE, (match) => {
    const token = `[[L${placeholders.length}]]`;
    placeholders.push(match);
    return token;
  });
  return { masked, placeholders };
}

function restoreLegalEntities(text: string, placeholders: string[]): string {
  if (!text || placeholders.length === 0) return text;
  let restored = text;
  placeholders.forEach((orig, idx) => {
    const re = new RegExp(`\\[\\s*\\[\\s*L\\s*${idx}\\s*\\]\\s*\\]`, "g");
    restored = restored.replace(re, orig);
  });
  return restored;
}

const CHROME_EXT_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
};

function extractChromeExtEntry(entry: unknown): string | null {
  if (typeof entry === "string") return entry.trim();
  if (Array.isArray(entry) && typeof entry[0] === "string") return entry[0].trim();
  return null;
}

function isAlreadyTargetIndic(trimmed: string, targetLang: string, sourceLang: string): boolean {
  if (sourceLang === targetLang && targetLang !== "auto") return true;
  if (sourceLang === "auto" && !/[a-zA-Z]/.test(trimmed)) {
    if (targetLang === "kn" && /[\u0C80-\u0CFF]/.test(trimmed) && !/[\u0900-\u097F]/.test(trimmed)) {
      return true;
    }
    if (targetLang === "hi" && /[\u0900-\u097F]/.test(trimmed) && !/[\u0C80-\u0CFF]/.test(trimmed)) {
      return true;
    }
  }
  return false;
}

export async function translateText(
  text: string,
  targetLang: string = "en",
  sourceLang: string = "auto",
): Promise<string> {
  if (!text || typeof text !== "string") return text;
  const trimmed = text.normalize("NFC").trim();
  if (!trimmed) return text;

  if (isAlreadyTargetIndic(trimmed, targetLang, sourceLang)) {
    return trimmed;
  }

  const key = getCacheKey(trimmed, targetLang, sourceLang);
  if (translationCache.has(key)) {
    return translationCache.get(key)!;
  }

  const shouldProtect = targetLang !== "en";
  const { masked, placeholders } = shouldProtect
    ? protectLegalEntities(trimmed)
    : { masked: trimmed, placeholders: [] };

  const encodedQuery = encodeURIComponent(masked);
  const sl = encodeURIComponent(sourceLang || "auto");
  const tl = encodeURIComponent(targetLang);

  // Provider 1: Google Chrome-Extension API
  try {
    const url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${sl}&tl=${tl}&q=${encodedQuery}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4500);

    const response = await fetch(url, {
      signal: controller.signal,
      headers: CHROME_EXT_HEADERS,
    });
    clearTimeout(timeoutId);

    if (response.ok) {
      const data = await response.json();
      const rawResult = Array.isArray(data) ? extractChromeExtEntry(data[0]) : null;
      if (rawResult) {
        const restored = restoreLegalEntities(rawResult, placeholders).normalize("NFC");
        setCache(key, restored);
        return restored;
      }
    }
  } catch {
    // Fall through
  }

  // Provider 2: Google Android Translate API
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=at&sl=${sl}&tl=${tl}&dt=t&q=${encodedQuery}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4000);

    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent":
          "GoogleTranslate/6.28.0.05.357838192 (Linux; U; Android 12; Pixel 6)",
      },
    });
    clearTimeout(timeoutId);

    if (response.ok) {
      const data = await response.json();
      if (Array.isArray(data) && Array.isArray(data[0])) {
        const full = (data[0] as any[])
          .map((seg) => (Array.isArray(seg) && seg[0] ? seg[0] : ""))
          .join("")
          .trim();
        if (full) {
          const restored = restoreLegalEntities(full, placeholders).normalize("NFC");
          setCache(key, restored);
          return restored;
        }
      }
    }
  } catch {
    // Fall through
  }

  return text;
}

async function translateBatchViaChromeExt(
  uniqueTexts: string[],
  targetLang: string,
  sourceLang: string,
): Promise<Map<string, string> | null> {
  const shouldProtect = targetLang !== "en";
  const maskedItems = uniqueTexts.map((t) =>
    shouldProtect ? protectLegalEntities(t) : { masked: t, placeholders: [] }
  );

  const params = new URLSearchParams();
  params.append("sl", sourceLang || "auto");
  params.append("tl", targetLang);
  for (const item of maskedItems) {
    params.append("q", item.masked);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 6000);
  try {
    const response = await fetch("https://clients5.google.com/translate_a/t?client=dict-chrome-ex", {
      method: "POST",
      signal: controller.signal,
      headers: {
        ...CHROME_EXT_HEADERS,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
    });
    if (!response.ok) return null;
    const data = await response.json();
    if (!Array.isArray(data) || data.length !== uniqueTexts.length) {
      return null;
    }
    const mapped = new Map<string, string>();
    for (let i = 0; i < uniqueTexts.length; i++) {
      const rawResult = extractChromeExtEntry(data[i]);
      if (rawResult) {
        const restored = restoreLegalEntities(rawResult, maskedItems[i].placeholders).normalize("NFC");
        mapped.set(uniqueTexts[i], restored);
        setCache(getCacheKey(uniqueTexts[i], targetLang, sourceLang), restored);
      }
    }
    return mapped;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function translateArray(
  texts: string[],
  targetLang: string = "en",
  sourceLang: string = "auto",
): Promise<string[]> {
  if (!Array.isArray(texts) || texts.length === 0) return [];

  const resolved = new Map<string, string>();
  const needed: string[] = [];
  const seenNeeded = new Set<string>();

  for (const item of texts) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || isAlreadyTargetIndic(trimmed, targetLang, sourceLang)) {
      resolved.set(item, item);
      continue;
    }
    const key = getCacheKey(trimmed, targetLang, sourceLang);
    if (translationCache.has(key)) {
      resolved.set(trimmed, translationCache.get(key)!);
      continue;
    }
    if (!seenNeeded.has(trimmed)) {
      seenNeeded.add(trimmed);
      needed.push(trimmed);
    }
  }

  const MAX_ITEMS = 25;
  const MAX_CHARS = 3500;
  for (let i = 0; i < needed.length; ) {
    const batch: string[] = [];
    let chars = 0;
    while (
      i < needed.length &&
      batch.length < MAX_ITEMS &&
      (batch.length === 0 || chars + needed[i].length <= MAX_CHARS)
    ) {
      batch.push(needed[i]);
      chars += needed[i].length;
      i++;
    }

    const batchRes = await translateBatchViaChromeExt(batch, targetLang, sourceLang);
    for (const orig of batch) {
      if (batchRes && batchRes.has(orig)) {
        resolved.set(orig, batchRes.get(orig)!);
      } else {
        const single = await translateText(orig, targetLang, sourceLang);
        resolved.set(orig, single);
      }
    }
  }

  return texts.map((item) => {
    if (typeof item !== "string") return item;
    const trimmed = item.trim();
    if (!trimmed) return item;
    return resolved.get(item) ?? resolved.get(trimmed) ?? item;
  });
}

export async function translateAnalyzeResponse(
  data: AnalyzeResponse,
  targetLang: string,
): Promise<AnalyzeResponse> {
  if (!data || targetLang === "en") return data;

  const clone: AnalyzeResponse = JSON.parse(JSON.stringify(data));
  const items: { text: string; setter: (v: string) => void }[] = [];

  const add = (val: string | null | undefined, setter: (v: string) => void) => {
    if (typeof val === "string" && val.trim().length > 0) {
      items.push({ text: val.trim(), setter });
    }
  };

  add(clone.analysis?.domain?.display_name, (v) => { clone.analysis.domain.display_name = v; });
  add(clone.analysis?.issue?.display_name, (v) => { clone.analysis.issue.display_name = v; });
  add(clone.analysis?.issue?.issue_match_reason, (v) => { clone.analysis.issue.issue_match_reason = v; });
  add(clone.clarification_question, (v) => { clone.clarification_question = v; });
  add(clone.fallback_message, (v) => { clone.fallback_message = v; });
  add(clone.disclaimer, (v) => { clone.disclaimer = v; });

  if (Array.isArray(clone.action_steps)) {
    clone.action_steps.forEach((step, idx) => {
      add(step, (v) => { clone.action_steps[idx] = v; });
    });
  }
  if (Array.isArray(clone.legal_provisions)) {
    clone.legal_provisions.forEach((prov, idx) => {
      add(prov.title, (v) => { clone.legal_provisions[idx].title = v; });
      add(prov.simplified_explanation, (v) => { clone.legal_provisions[idx].simplified_explanation = v; });
      add(prov.provision_relevance_rationale, (v) => { clone.legal_provisions[idx].provision_relevance_rationale = v; });
    });
  }
  if (Array.isArray(clone.portals)) {
    clone.portals.forEach((p, idx) => {
      add(p.purpose, (v) => { clone.portals[idx].purpose = v; });
    });
  }
  if (clone.answer_en && typeof clone.answer_en === "object") {
    add(clone.answer_en.short_direct_answer, (v) => {
      clone.answer_en!.short_direct_answer = v;
    });
    if (Array.isArray(clone.answer_en.what_to_do)) {
      clone.answer_en.what_to_do.forEach((step, idx) => {
        add(step, (v) => { clone.answer_en!.what_to_do[idx] = v; });
      });
    }
    if (Array.isArray(clone.answer_en.your_rights)) {
      clone.answer_en.your_rights.forEach((right, idx) => {
        add(right, (v) => { clone.answer_en!.your_rights[idx] = v; });
      });
    }
  }

  if (items.length > 0) {
    const translated = await translateArray(items.map((it) => it.text), targetLang, "en");
    items.forEach((it, idx) => {
      if (translated[idx] && translated[idx].trim()) {
        it.setter(translated[idx].trim());
      }
    });
  }

  clone.language = targetLang;
  return clone;
}
