"use strict";

// In-memory cache for translations (max 2000 entries)
const translationCache = new Map();
const MAX_CACHE_SIZE = 2000;

function getCacheKey(text, targetLang, sourceLang) {
  return `${sourceLang || "auto"}:${targetLang}:${text}`;
}

function setCache(key, val) {
  if (translationCache.size >= MAX_CACHE_SIZE) {
    // Delete oldest entry
    const firstKey = translationCache.keys().next().value;
    translationCache.delete(firstKey);
  }
  translationCache.set(key, val);
}

/**
 * Detect script / Romanized Indic markers.
 * Supports Kannada (script + Kanglish), Hindi (Devanagari + Hinglish), and English.
 */
const KANGLISH_HINT_RE = /\b(nanna|namma|nanage|nimage|duddu|hana|aagide|agide|madiddare|madidru|illade|kottilla|sambala|gaadi|vanchane|badige|thevani|oppanda|kelasa)\b/i;
const HINGLISH_HINT_RE = /\b(mera|mere|meri|mujhe|bina|paise|rupaye|kat\s+gaye|nahi|nahin|dhokha|tankhwah|gaadi|chalann|jurmana|kiraya|samjhauta|kaat\s+diya|rok\s+li)\b/i;

function detectScript(text) {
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

// Protect statutory section numbers and official portal/act names during translation.
// Uses numeric placeholders so translation engines preserve exact references verbatim.
const PROTECTED_LEGAL_ENTITY_RE =
  /\b(?:Sections?\s+\d+[A-Za-z0-9()_/-]*(?:\s*(?:and|,|&)\s*\d+[A-Za-z0-9()_/-]*)*|Rules?\s+\d+[A-Za-z0-9()_/-]*|Articles?\s+\d+[A-Za-z0-9()_-]*|Motor Vehicles Act(?:,\s*1988)?|Central Motor Vehicles Rules(?:,\s*1989)?|Bharatiya Nyaya Sanhita(?:,\s*2023)?|Information Technology Act(?:,\s*2000)?|Consumer Protection Act(?:,\s*2019)?|DigiLocker|mParivahan|MoRTH|Parivahan|Vahan|e-Challan|OTP|UPI|PUC|RC|DL)\b/g;

function protectLegalEntities(text) {
  const placeholders = [];
  const masked = text.replace(PROTECTED_LEGAL_ENTITY_RE, (match) => {
    const token = `[[L${placeholders.length}]]`;
    placeholders.push(match);
    return token;
  });
  return { masked, placeholders };
}

function restoreLegalEntities(text, placeholders) {
  if (!text || !placeholders || placeholders.length === 0) return text;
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

function isAlreadyTargetIndic(trimmed, targetLang, sourceLang) {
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

function extractChromeExtEntry(entry) {
  if (typeof entry === "string") return entry.trim();
  if (Array.isArray(entry) && typeof entry[0] === "string") return entry[0].trim();
  return null;
}

/**
 * Translate a single text string using resilient multi-provider translation.
 * Uses primary Google Chrome-extension endpoint with automatic fallback to
 * Android Translate endpoint and MyMemory Translation API.
 * Gracefully falls back to the original text on any total network failure or timeout.
 */
async function translateText(text, targetLang = "en", sourceLang = "auto") {
  if (!text || typeof text !== "string") return text;
  const trimmed = text.normalize("NFC").trim();
  if (!trimmed) return text;

  if (isAlreadyTargetIndic(trimmed, targetLang, sourceLang)) {
    return trimmed;
  }

  const key = getCacheKey(trimmed, targetLang, sourceLang);
  if (translationCache.has(key)) {
    return translationCache.get(key);
  }

  const shouldProtect = targetLang !== "en";
  const { masked, placeholders } = shouldProtect
    ? protectLegalEntities(trimmed)
    : { masked: trimmed, placeholders: [] };

  const encodedQuery = encodeURIComponent(masked);
  const sl = encodeURIComponent(sourceLang || "auto");
  const tl = encodeURIComponent(targetLang);

  // --- Provider 1: Google Chrome-Extension API ---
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
        const result = restoreLegalEntities(rawResult, placeholders).normalize("NFC");
        setCache(key, result);
        return result;
      }
    }
  } catch (_err) {
    // Fall through to next provider
  }

  // --- Provider 2: Google Android Translate API ---
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=at&sl=${sl}&tl=${tl}&dt=t&q=${encodedQuery}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4000);

    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "GoogleTranslate/6.28.0.05.421483610 (Linux; U; Android 12)",
      },
    });
    clearTimeout(timeoutId);

    if (response.ok) {
      const data = await response.json();
      if (Array.isArray(data) && Array.isArray(data[0])) {
        const translated = data[0]
          .map((chunk) => (Array.isArray(chunk) && chunk[0] ? chunk[0] : ""))
          .join("");
        if (translated && translated.trim()) {
          const restored = restoreLegalEntities(translated.trim(), placeholders).normalize("NFC");
          setCache(key, restored);
          return restored;
        }
      }
    }
  } catch (_err) {
    // Fall through to next provider
  }

  // --- Provider 3: MyMemory Translation API ---
  try {
    if (masked.length <= 500) {
      const src = sourceLang === "auto" ? "" : sourceLang;
      const pair = src ? `${src}|${targetLang}` : targetLang;
      const url = `https://api.mymemory.translated.net/get?q=${encodedQuery}&langpair=${encodeURIComponent(pair)}`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4000);

      const response = await fetch(url, { signal: controller.signal });
      clearTimeout(timeoutId);

      if (response.ok) {
        const data = await response.json();
        const statusOk = data?.responseStatus === 200 || data?.responseStatus === "200";
        const translated = data?.responseData?.translatedText;
        if (
          statusOk &&
          translated &&
          translated.trim() &&
          !translated.startsWith("MYMEMORY WARNING") &&
          !translated.includes("QUERY LENGTH LIMIT")
        ) {
          const restored = restoreLegalEntities(translated.trim(), placeholders).normalize("NFC");
          setCache(key, restored);
          return restored;
        }
      }
    }
  } catch (_err) {
    // Final fallback
  }

  return text;
}

async function translateBatchViaChromeExt(uniqueTexts, targetLang, sourceLang) {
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
    const mapped = new Map();
    for (let i = 0; i < uniqueTexts.length; i++) {
      const rawResult = extractChromeExtEntry(data[i]);
      if (rawResult) {
        const restored = restoreLegalEntities(rawResult, maskedItems[i].placeholders).normalize("NFC");
        mapped.set(uniqueTexts[i], restored);
        setCache(getCacheKey(uniqueTexts[i], targetLang, sourceLang), restored);
      }
    }
    return mapped;
  } catch (_err) {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function mapWithConcurrency(items, concurrency, fn) {
  const results = new Array(items.length);
  let nextIdx = 0;
  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await fn(items[idx], idx);
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

/**
 * Translate an array of text strings using batched translation with bounded-concurrency fallback.
 */
async function translateArray(texts, targetLang = "en", sourceLang = "auto") {
  if (!Array.isArray(texts)) return texts;
  if (texts.length === 0) return [];

  const resolved = new Map();
  const needed = [];
  const seenNeeded = new Set();

  for (const item of texts) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || isAlreadyTargetIndic(trimmed, targetLang, sourceLang)) {
      resolved.set(item, item);
      continue;
    }
    const key = getCacheKey(trimmed, targetLang, sourceLang);
    if (translationCache.has(key)) {
      resolved.set(trimmed, translationCache.get(key));
      continue;
    }
    if (!seenNeeded.has(trimmed)) {
      seenNeeded.add(trimmed);
      needed.push(trimmed);
    }
  }

  // Batch translate uncached unique strings in chunks (<= 25 items and <= 3500 chars)
  const MAX_ITEMS = 25;
  const MAX_CHARS = 3500;
  const batches = [];
  let currentBatch = [];
  let currentChars = 0;

  for (const text of needed) {
    if (
      currentBatch.length >= MAX_ITEMS ||
      (currentBatch.length > 0 && currentChars + text.length > MAX_CHARS)
    ) {
      batches.push(currentBatch);
      currentBatch = [];
      currentChars = 0;
    }
    currentBatch.push(text);
    currentChars += text.length;
  }
  if (currentBatch.length > 0) {
    batches.push(currentBatch);
  }

  for (const batch of batches) {
    const batchResult = await translateBatchViaChromeExt(batch, targetLang, sourceLang);
    const missing = [];
    for (const orig of batch) {
      if (batchResult && batchResult.has(orig)) {
        resolved.set(orig, batchResult.get(orig));
      } else {
        missing.push(orig);
      }
    }
    if (missing.length > 0) {
      await mapWithConcurrency(missing, 4, async (orig) => {
        const t = await translateText(orig, targetLang, sourceLang);
        resolved.set(orig, t);
      });
    }
  }

  return texts.map((item) => {
    if (typeof item !== "string") return item;
    const trimmed = item.trim();
    if (!trimmed) return item;
    if (resolved.has(item)) return resolved.get(item);
    if (resolved.has(trimmed)) return resolved.get(trimmed);
    return item;
  });
}

/**
 * Translate citizen-facing textual content in an AnalyzeResponse object
 * to the requested target language (Hindi or Kannada).
 * If targetLang is 'en' or translation fails, returns data unmodified.
 */
async function translateAnalyzeResponse(data, targetLang) {
  if (!targetLang || targetLang === "en" || !data || typeof data !== "object") {
    return data;
  }

  try {
    const cloned = JSON.parse(JSON.stringify(data));
    const items = [];

    function add(getter, setter) {
      const val = getter();
      if (typeof val === "string" && val.trim().length > 0) {
        items.push({ text: val.trim(), setter });
      }
    }

    if (cloned.analysis?.domain) {
      add(() => cloned.analysis.domain.display_name, (v) => { cloned.analysis.domain.display_name = v; });
    }
    if (cloned.analysis?.issue) {
      add(() => cloned.analysis.issue.display_name, (v) => { cloned.analysis.issue.display_name = v; });
      add(() => cloned.analysis.issue.issue_match_reason, (v) => { cloned.analysis.issue.issue_match_reason = v; });
    }
    if (cloned.clarification_question) {
      add(() => cloned.clarification_question, (v) => { cloned.clarification_question = v; });
    }
    if (cloned.fallback_message) {
      add(() => cloned.fallback_message, (v) => { cloned.fallback_message = v; });
    }
    if (cloned.disclaimer) {
      add(() => cloned.disclaimer, (v) => { cloned.disclaimer = v; });
    }
    if (Array.isArray(cloned.action_steps)) {
      cloned.action_steps.forEach((step, idx) => {
        add(() => step, (v) => { cloned.action_steps[idx] = v; });
      });
    }
    if (Array.isArray(cloned.legal_provisions)) {
      cloned.legal_provisions.forEach((p, idx) => {
        add(() => p.title, (v) => { cloned.legal_provisions[idx].title = v; });
        add(() => p.simplified_explanation, (v) => { cloned.legal_provisions[idx].simplified_explanation = v; });
        add(() => p.provision_relevance_rationale, (v) => { cloned.legal_provisions[idx].provision_relevance_rationale = v; });
      });
    }
    if (Array.isArray(cloned.portals)) {
      cloned.portals.forEach((p, idx) => {
        add(() => p.purpose, (v) => { cloned.portals[idx].purpose = v; });
      });
    }
    if (cloned.answer_en && typeof cloned.answer_en === "object") {
      add(
        () => cloned.answer_en.short_direct_answer,
        (v) => { cloned.answer_en.short_direct_answer = v; }
      );
      if (Array.isArray(cloned.answer_en.what_to_do)) {
        cloned.answer_en.what_to_do.forEach((step, idx) => {
          add(() => step, (v) => { cloned.answer_en.what_to_do[idx] = v; });
        });
      }
      if (Array.isArray(cloned.answer_en.your_rights)) {
        cloned.answer_en.your_rights.forEach((right, idx) => {
          add(() => right, (v) => { cloned.answer_en.your_rights[idx] = v; });
        });
      }
    }

    if (items.length === 0) return cloned;

    const texts = items.map((it) => it.text);
    const translated = await translateArray(texts, targetLang, "en");

    items.forEach((it, idx) => {
      if (translated[idx] && typeof translated[idx] === "string" && translated[idx].trim()) {
        it.setter(translated[idx].trim());
      }
    });

    cloned.language = targetLang;
    return cloned;
  } catch (_err) {
    return data;
  }
}

module.exports = {
  detectScript,
  translateText,
  translateArray,
  translateAnalyzeResponse,
  translationCache,
};
