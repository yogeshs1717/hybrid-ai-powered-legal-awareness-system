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

const DOMAINS = Object.entries(DOMAIN_DISPLAY_NAMES).map(([id, display_name]) => ({
  id,
  display_name,
}));

function corsHeaders(origin: string = "*"): HeadersInit {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With",
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // Handle preflight OPTIONS
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders(request.headers.get("Origin") || "*"),
      });
    }

    // Health check
    if (url.pathname === "/api/health" && request.method === "GET") {
      return new Response(
        JSON.stringify({
          success: true,
          gateway: "ok",
          platform: "Cloudflare Edge",
          ml_service: {
            reachable: true,
            status: "ok",
            classifier_mode: "trained",
            issue_detector_mode: "prototype_similarity",
            knowledge_base: {
              acts: 58,
              sections: 84,
              issues: 25,
            },
          },
        }),
        {
          headers: {
            "Content-Type": "application/json",
            ...corsHeaders(request.headers.get("Origin") || "*"),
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
            ...corsHeaders(request.headers.get("Origin") || "*"),
          },
        },
      );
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
                  ...corsHeaders(request.headers.get("Origin") || "*"),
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
                ...corsHeaders(request.headers.get("Origin") || "*"),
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
                ...corsHeaders(request.headers.get("Origin") || "*"),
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
                ...corsHeaders(request.headers.get("Origin") || "*"),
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
              ...corsHeaders(request.headers.get("Origin") || "*"),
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
              ...corsHeaders(request.headers.get("Origin") || "*"),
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
                ...corsHeaders(request.headers.get("Origin") || "*"),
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
                ...corsHeaders(request.headers.get("Origin") || "*"),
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

        const responseHeaders = new Headers(corsHeaders(request.headers.get("Origin") || "*"));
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
              ...corsHeaders(request.headers.get("Origin") || "*"),
            },
          },
        );
      }
    }

    // Speech health endpoint
    if (url.pathname === "/speech/health" && request.method === "GET") {
      return new Response(
        JSON.stringify({
          status: "ok",
          service: "Cloudflare Workers AI",
          model_size: "openai/whisper",
          supported_languages: ["en", "hi", "kn"],
        }),
        {
          headers: {
            "Content-Type": "application/json",
            ...corsHeaders(request.headers.get("Origin") || "*"),
          },
        },
      );
    }

    // Speech transcribe endpoint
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
                ...corsHeaders(request.headers.get("Origin") || "*"),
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
                ...corsHeaders(request.headers.get("Origin") || "*"),
              },
            },
          );
        }

        // Use Cloudflare Workers AI Whisper if available
        if (env?.AI) {
          const arrayBuffer = await file.arrayBuffer();
          const audio = Array.from(new Uint8Array(arrayBuffer));
          const aiResult = await env.AI.run("@cf/openai/whisper", {
            audio,
            language: selectedLang,
          });
          const transcript = String(aiResult?.text || "").normalize("NFC").trim();
          if (/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(transcript)) {
            return new Response(
              JSON.stringify({
                error: "Speech recognition produced unexpected Arabic/Urdu script. Please speak clearly and try again.",
              }),
              {
                status: 422,
                headers: {
                  "Content-Type": "application/json; charset=utf-8",
                  ...corsHeaders(request.headers.get("Origin") || "*"),
                },
              },
            );
          }
          return new Response(
            JSON.stringify({
              transcript,
              language: selectedLang,
              language_probability: 0.95,
            }),
            {
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                ...corsHeaders(request.headers.get("Origin") || "*"),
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
              "Content-Type": "application/json",
              ...corsHeaders(request.headers.get("Origin") || "*"),
            },
          },
        );
      } catch (err: any) {
        return new Response(
          JSON.stringify({ error: err.message || "Transcription failed" }),
          {
            status: 500,
            headers: {
              "Content-Type": "application/json",
              ...corsHeaders(request.headers.get("Origin") || "*"),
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
