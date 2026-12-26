import type { Env, AnalyzeResponse } from "./types.ts";
import { loadModels } from "./modelDataLoader.ts";
import { predictDomain } from "./classifier.ts";
import { detectIssue } from "./issueDetector.ts";
import { retrieveLegalIntelligence } from "./legalEngine.ts";
import { buildAnalyzeResponse, DOMAIN_DISPLAY_NAMES } from "./responseBuilder.ts";
import {
  detectScript,
  translateText,
  translateArray,
  translateAnalyzeResponse,
} from "./translator.ts";
import {
  listEdgeProviders,
  compareWithEdgeLlm,
  VALID_PROVIDERS,
  VALID_LANGUAGES,
  type LlmProviderId,
  type LlmLanguage,
} from "./llmCompare.ts";

const DOMAINS = Object.entries(DOMAIN_DISPLAY_NAMES).map(([id, display_name]) => ({
  id,
  display_name,
}));

const DEFAULT_ALLOWED_ORIGINS = new Set([
  "https://legallens.shreeharsha.online",
  "https://www.legallens.shreeharsha.online",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]);

function corsHeaders(origin: string | null, env?: Env): HeadersInit {
  const extra = (env?.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const allowed = new Set([...DEFAULT_ALLOWED_ORIGINS, ...extra]);
  const isLocalDev =
    typeof origin === "string" && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  const allowOrigin =
    origin && (allowed.has(origin) || isLocalDev)
      ? origin
      : "https://legallens.shreeharsha.online";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With",
  };
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

const ARABIC_URDU_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const KANNADA_RE = /[\u0C80-\u0CFF]/g;
const DEVANAGARI_RE = /[\u0900-\u097F]/g;

function validateEdgeTranscriptScript(transcript: string, lang: string): string | null {
  if (!transcript || !transcript.trim()) return null;
  if (ARABIC_URDU_RE.test(transcript)) {
    return lang === "hi"
      ? "Speech recognition produced unexpected Arabic/Urdu script instead of Devanagari Hindi. Please speak clearly in Hindi and try again."
      : `Speech recognition produced unexpected Arabic/Urdu script for '${lang}'. Please try again.`;
  }
  if (lang === "kn") {
    const knMatches = transcript.match(KANNADA_RE) || [];
    const latinMatches = transcript.replace(/\b(OTP|FIR|ATM|UPI|KYC|SMS|PIN|RC|DL|PUC|MVA)\b/g, "").match(/[a-zA-Z]/g) || [];
    const total = knMatches.length + latinMatches.length;
    if ((knMatches.length === 0 && latinMatches.length > 0) || (total > 0 && knMatches.length / total < 0.6)) {
      return "Could not capture clear Kannada script from your recording. Please speak clearly in Kannada and try again.";
    }
  }
  if (lang === "hi") {
    const hiMatches = transcript.match(DEVANAGARI_RE) || [];
    const latinMatches = transcript.replace(/\b(OTP|FIR|ATM|UPI|KYC|SMS|PIN|RC|DL|PUC|MVA)\b/g, "").match(/[a-zA-Z]/g) || [];
    const total = hiMatches.length + latinMatches.length;
    if ((hiMatches.length === 0 && latinMatches.length > 0) || (total > 0 && hiMatches.length / total < 0.5)) {
      return "Could not capture clear Hindi Devanagari script from your recording. Please speak clearly in Hindi and try again.";
    }
  }
  return null;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // Handle preflight OPTIONS
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders(request.headers.get("Origin"), env),
      });
    }

    // Health check — confirms Worker + models/KB load without exposing secrets
    if (url.pathname === "/api/health" && request.method === "GET") {
      let modelsReady = false;
      let kbCounts = { acts: 0, issues: 0 };
      try {
        const loaded = await loadModels(env);
        modelsReady = Boolean(loaded.domainModel && loaded.issueModel && loaded.kb);
        kbCounts = {
          acts: Object.keys(loaded.kb.acts || {}).length,
          issues: Object.keys(loaded.kb.issue_mappings || {}).length,
        };
      } catch {
        modelsReady = false;
      }
      return new Response(
        JSON.stringify({
          success: true,
          ready: modelsReady,
          gateway: "ok",
          platform: "Cloudflare Edge",
          ml_service: {
            reachable: modelsReady,
            status: modelsReady ? "ok" : "degraded",
            classifier_mode: "trained",
            issue_detector_mode: "prototype_similarity",
            knowledge_base: kbCounts,
          },
        }),
        {
          status: modelsReady ? 200 : 503,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            ...corsHeaders(request.headers.get("Origin"), env),
          },
        },
      );
    }

    // Domains endpoint
    if (url.pathname === "/api/domains" && request.method === "GET") {
      return new Response(
        JSON.stringify({ success: true, domains: DOMAINS }),
        {
          headers: {
            "Content-Type": "application/json",
            ...corsHeaders(request.headers.get("Origin"), env),
          },
        },
      );
    }

    // External LLM comparison providers metadata
    if (url.pathname === "/api/compare-llm/providers" && request.method === "GET") {
      return new Response(
        JSON.stringify({ success: true, providers: listEdgeProviders(env) }),
        {
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            ...corsHeaders(request.headers.get("Origin"), env),
          },
        },
      );
    }

    // External LLM side-by-side comparison endpoint
    if (url.pathname === "/api/compare-llm" && request.method === "POST") {
      try {
        const body: any = await request.json();
        const provider =
          typeof body?.provider === "string" ? body.provider.toLowerCase().trim() : "";
        const query =
          typeof body?.query === "string" ? body.query.normalize("NFC").trim() : "";
        const rawLang =
          typeof body?.language === "string" ? body.language.toLowerCase().trim() : "en";

        if (!provider || !VALID_PROVIDERS.includes(provider as LlmProviderId)) {
          return new Response(
            JSON.stringify({
              error: "Unsupported provider. Expected one of: gemini, openai, anthropic, openrouter.",
            }),
            {
              status: 400,
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                ...corsHeaders(request.headers.get("Origin"), env),
              },
            },
          );
        }

        if (!query) {
          return new Response(
            JSON.stringify({
              error: "Query is required and cannot be empty.",
            }),
            {
              status: 400,
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                ...corsHeaders(request.headers.get("Origin"), env),
              },
            },
          );
        }

        if (query.length > 3000) {
          return new Response(
            JSON.stringify({
              error: "Query exceeds maximum allowed length of 3000 characters.",
            }),
            {
              status: 400,
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                ...corsHeaders(request.headers.get("Origin"), env),
              },
            },
          );
        }

        if (!Object.prototype.hasOwnProperty.call(VALID_LANGUAGES, rawLang)) {
          return new Response(
            JSON.stringify({
              error: "Unsupported language. Expected one of: en, kn, hi.",
            }),
            {
              status: 400,
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                ...corsHeaders(request.headers.get("Origin"), env),
              },
            },
          );
        }

        const result = await compareWithEdgeLlm(
          provider as LlmProviderId,
          query,
          rawLang as LlmLanguage,
          env,
        );
        return new Response(JSON.stringify(result.body), {
          status: result.status,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            ...corsHeaders(request.headers.get("Origin"), env),
          },
        });
      } catch (err: any) {
        return new Response(
          JSON.stringify({
            error: err?.message || "Failed to run external LLM comparison.",
          }),
          {
            status: 500,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              ...corsHeaders(request.headers.get("Origin"), env),
            },
          },
        );
      }
    }

    // Translate endpoint
    if (url.pathname === "/api/translate" && request.method === "POST") {
      try {
        const body: any = await request.json();
        const target = String(body?.target || body?.targetLang || body?.target_lang || "en")
          .toLowerCase()
          .trim();
        const source = String(body?.source || body?.sourceLang || body?.source_lang || "auto")
          .toLowerCase()
          .trim();
        const { text, texts, response: analyzePayload } = body || {};

        if (analyzePayload && typeof analyzePayload === "object") {
          if (!["en", "hi", "kn"].includes(target)) {
            return new Response(
              JSON.stringify({
                success: false,
                error: "invalid_input",
                detail: "Target language must be 'en', 'hi', or 'kn'.",
              }),
              {
                status: 400,
                headers: {
                  "Content-Type": "application/json; charset=utf-8",
                  ...corsHeaders(request.headers.get("Origin"), env),
                },
              },
            );
          }
          const translatedResponse =
            target === "en" ? analyzePayload : await translateAnalyzeResponse(analyzePayload, target);
          return new Response(
            JSON.stringify({ success: true, translatedResponse, target }),
            {
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                ...corsHeaders(request.headers.get("Origin"), env),
              },
            },
          );
        }

        if (!text && !Array.isArray(texts)) {
          return new Response(
            JSON.stringify({
              success: false,
              error: "invalid_input",
              detail: "Field 'text', 'texts', or 'response' is required.",
            }),
            {
              status: 400,
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                ...corsHeaders(request.headers.get("Origin"), env),
              },
            },
          );
        }

        if (text) {
          const translated = await translateText(String(text), target, source);
          return new Response(
            JSON.stringify({ success: true, translated, target, source }),
            {
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                ...corsHeaders(request.headers.get("Origin"), env),
              },
            },
          );
        }

        const translated = await translateArray(texts, target, source);
        return new Response(
          JSON.stringify({ success: true, translated, target, source }),
          {
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              ...corsHeaders(request.headers.get("Origin"), env),
            },
          },
        );
      } catch (err: any) {
        return new Response(
          JSON.stringify({ success: false, error: err.message || "Translation error" }),
          {
            status: 500,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              ...corsHeaders(request.headers.get("Origin"), env),
            },
          },
        );
      }
    }

    // Legal Analysis endpoint
    if (url.pathname === "/api/analyze" && request.method === "POST") {
      const requestId = crypto.randomUUID();
      try {
        const body: any = await request.json();
        const scenario = typeof body?.scenario === "string" ? body.scenario.normalize("NFC").trim() : "";

        if (!scenario || scenario.length < 10) {
          return new Response(
            JSON.stringify({
              success: false,
              request_id: requestId,
              error: "invalid_input",
              detail: "Please describe your situation in a bit more detail (at least 10 characters).",
            }),
            {
              status: 400,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders(request.headers.get("Origin"), env),
              },
            },
          );
        }

        if (scenario.length > 3000) {
          return new Response(
            JSON.stringify({
              success: false,
              request_id: requestId,
              error: "invalid_input",
              detail: "Scenario text exceeds 3000 characters.",
            }),
            {
              status: 400,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders(request.headers.get("Origin"), env),
              },
            },
          );
        }

        const explicitLang =
          typeof body.language === "string" || typeof body.inputLanguage === "string"
            ? (body.language || body.inputLanguage).toLowerCase().trim()
            : null;

        const detectedScript =
          explicitLang && ["kn", "hi", "en"].includes(explicitLang)
            ? explicitLang
            : detectScript(scenario);

        // Output language ALWAYS defaults to English ("en"), decoupled from input language.
        const rawTarget =
          typeof body.targetLanguage === "string"
            ? body.targetLanguage.toLowerCase().trim()
            : typeof body.responseLanguage === "string"
              ? body.responseLanguage.toLowerCase().trim()
              : "en";
        const targetLang = ["kn", "hi", "en"].includes(rawTarget) ? rawTarget : "en";

        // Translate-first: if citizen typed/spoke in Hindi or Kannada, translate to literal English first
        let analysisScenario = scenario;
        if (detectedScript !== "en") {
          try {
            const eng = await translateText(scenario, "en", detectedScript);
            if (eng && eng.trim().length >= 10) {
              analysisScenario = eng.normalize("NFC").trim();
            }
          } catch {
            // Fall back to original
          }
        }

        // Load edge models & KB
        const { domainModel, issueModel, kb, stopWords } = await loadModels(env);

        // 1. Predict domain
        const domainPred = predictDomain(analysisScenario, domainModel, stopWords);

        // 2. Detect issue
        const issueDet = detectIssue(
          analysisScenario,
          domainPred.domain_id,
          issueModel,
          kb.issue_mappings,
          stopWords,
        );

        // 3. Retrieve legal intelligence
        const intelligence = retrieveLegalIntelligence(
          issueDet ? issueDet.issue_id : null,
          analysisScenario,
          kb,
        );

        // 4. Build English response + driver summary
        let finalResponse: AnalyzeResponse = buildAnalyzeResponse(
          requestId,
          analysisScenario,
          domainPred,
          issueDet,
          intelligence,
          {
            detected_language: detectedScript,
            detected_script:
              detectedScript === "kn"
                ? "Kannada"
                : detectedScript === "hi"
                  ? "Devanagari"
                  : "Latin",
          },
        );

        const firstProv = finalResponse.legal_provisions[0];
        const shortDirectAnswer = firstProv?.simplified_explanation
          ? firstProv.simplified_explanation.split(/(?<=[.!?])\s+/).slice(0, 2).join(" ")
          : finalResponse.analysis.issue.issue_match_reason || finalResponse.clarification_question || "";
        const yourRights: string[] = [];
        for (const p of finalResponse.legal_provisions) {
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
        finalResponse.original_query = scenario;
        finalResponse.normalized_query_en = analysisScenario;
        finalResponse.answer_en = {
          short_direct_answer: shortDirectAnswer,
          what_to_do: finalResponse.action_steps.slice(0, 4),
          exact_law_sections: finalResponse.legal_provisions.slice(0, 4).map((p) => ({
            act: p.act,
            section: p.section,
            title: p.title,
            official_url: p.official_source?.url || null,
          })),
          your_rights: yourRights,
        };

        // Translate only when explicitly requested
        if (targetLang && targetLang !== "en") {
          finalResponse = await translateAnalyzeResponse(finalResponse, targetLang);
        }

        const responseHeaders = new Headers(corsHeaders(request.headers.get("Origin"), env));
        responseHeaders.set("Content-Type", "application/json; charset=utf-8");
        if (detectedScript !== "en") {
          responseHeaders.set("X-Detected-Language", detectedScript);
        }
        if (targetLang !== "en") {
          responseHeaders.set("Content-Language", targetLang);
        }

        return new Response(JSON.stringify(finalResponse), {
          status: 200,
          headers: responseHeaders,
        });
      } catch (err: any) {
        return new Response(
          JSON.stringify({
            success: false,
            request_id: requestId,
            error: "internal_error",
            detail: err.message || "An unexpected error occurred during analysis.",
          }),
          {
            status: 500,
            headers: {
              "Content-Type": "application/json",
              ...corsHeaders(request.headers.get("Origin"), env),
            },
          },
        );
      }
    }

    // Speech health endpoint
    if (url.pathname === "/speech/health" && request.method === "GET") {
      return new Response(
        JSON.stringify({
          status: env?.AI ? "ok" : "degraded",
          service: "Cloudflare Workers AI",
          model_size: "@cf/openai/whisper-large-v3-turbo",
          model_loaded: Boolean(env?.AI),
          supported_languages: ["en", "hi", "kn"],
        }),
        {
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            ...corsHeaders(request.headers.get("Origin"), env),
          },
        },
      );
    }

    // Speech transcribe endpoint (Cloudflare Workers AI whisper-large-v3-turbo)
    if (url.pathname === "/speech/transcribe" && request.method === "POST") {
      try {
        const formData = await request.formData();
        const file = formData.get("file") as Blob | null;
        const selectedLang = ((formData.get("language") as string | null) || "").trim().toLowerCase();

        if (!["en", "hi", "kn"].includes(selectedLang)) {
          return new Response(
            JSON.stringify({
              error: `Unsupported or missing language '${selectedLang}'. Choose 'en', 'hi', or 'kn'.`,
            }),
            {
              status: 400,
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                ...corsHeaders(request.headers.get("Origin"), env),
              },
            },
          );
        }

        if (!file || file.size === 0) {
          return new Response(
            JSON.stringify({ error: "Empty audio recording provided." }),
            {
              status: 400,
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                ...corsHeaders(request.headers.get("Origin"), env),
              },
            },
          );
        }

        if (env?.AI) {
          const arrayBuffer = await file.arrayBuffer();
          const audioBase64 = arrayBufferToBase64(arrayBuffer);
          const prompts: Record<string, string> = {
            en: "Indian Motor Vehicles Act legal complaint.",
            hi: "भारतीय मोटर वाहन अधिनियम कानूनी शिकायत।",
            kn: "ಭಾರತೀಯ ಮೋಟಾರು ವಾಹನ ಕಾಯ್ದೆ ಕಾನೂನು ದೂರು.",
          };

          const runWhisper = async (usePrompt: boolean) => {
            return await env.AI.run("@cf/openai/whisper-large-v3-turbo", {
              audio: audioBase64,
              language: selectedLang,
              task: "transcribe",
              vad_filter: true,
              condition_on_previous_text: false,
              beam_size: 5,
              hallucination_silence_threshold: 1.0,
              ...(usePrompt ? { initial_prompt: prompts[selectedLang] } : {}),
            });
          };

          let aiResult = await runWhisper(true);
          let transcript = String(aiResult?.text || "").normalize("NFC").trim();
          let scriptErr = validateEdgeTranscriptScript(transcript, selectedLang);

          if (scriptErr) {
            aiResult = await runWhisper(false);
            transcript = String(aiResult?.text || "").normalize("NFC").trim();
            scriptErr = validateEdgeTranscriptScript(transcript, selectedLang);
            if (scriptErr) {
              return new Response(JSON.stringify({ error: scriptErr }), {
                status: 422,
                headers: {
                  "Content-Type": "application/json; charset=utf-8",
                  ...corsHeaders(request.headers.get("Origin"), env),
                },
              });
            }
          }

          const info = aiResult?.transcription_info || {};
          return new Response(
            JSON.stringify({
              transcript,
              language: selectedLang,
              language_probability:
                typeof info.language_probability === "number" ? info.language_probability : 0.95,
              duration: typeof info.duration === "number" ? info.duration : undefined,
            }),
            {
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                ...corsHeaders(request.headers.get("Origin"), env),
              },
            },
          );
        }

        return new Response(
          JSON.stringify({
            error: "Cloudflare Workers AI Whisper binding not initialized.",
          }),
          {
            status: 503,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              ...corsHeaders(request.headers.get("Origin"), env),
            },
          },
        );
      } catch (err: any) {
        return new Response(
          JSON.stringify({ error: err.message || "Transcription failed" }),
          {
            status: 500,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              ...corsHeaders(request.headers.get("Origin"), env),
            },
          },
        );
      }
    }

    // Serve static frontend assets from Cloudflare Assets
    if (env?.ASSETS) {
      const assetResponse = await env.ASSETS.fetch(request);
      if (assetResponse.status === 404 && request.method === "GET") {
        // Single Page Application (SPA) routing fallback to index.html
        const rootUrl = new URL("/", request.url);
        return env.ASSETS.fetch(new Request(rootUrl.toString(), request));
      }
      return assetResponse;
    }

    return new Response("Not Found", { status: 404 });
  },
};
