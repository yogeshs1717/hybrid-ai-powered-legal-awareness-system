import type {
  DomainModelData,
  IssueModelData,
  KnowledgeBaseData,
  Env,
} from "./types.ts";

interface LoadedModels {
  domainModel: DomainModelData;
  issueModel: IssueModelData;
  kb: KnowledgeBaseData;
  stopWords: Set<string>;
}

let cachedModels: LoadedModels | null = null;

async function fetchJson(
  filename: string,
  env?: Env,
): Promise<any> {
  if (env?.ASSETS) {
    try {
      const res = await env.ASSETS.fetch(new Request(`http://assets/data/${filename}`));
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // Fall through to node fs if available
    }
  }

  // Node.js fallback (for tests and local dev)
  try {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const candidatePaths = [
      path.resolve(process.cwd(), "frontend/public/data", filename),
      path.resolve(process.cwd(), "frontend/dist/data", filename),
      path.resolve(process.cwd(), "public/data", filename),
      path.resolve(process.cwd(), "dist/data", filename),
    ];
    for (const p of candidatePaths) {
      try {
        const text = await fs.readFile(p, "utf-8");
        return JSON.parse(text);
      } catch {
        // try next
      }
    }
  } catch {
    // fs not available
  }

  throw new Error(`Could not load data file: ${filename}`);
}

export async function loadModels(env?: Env): Promise<LoadedModels> {
  if (cachedModels) {
    return cachedModels;
  }

  const [
    domainModel,
    issueModel,
    actsRaw,
    issueMappingsRaw,
    issueActionsRaw,
    stopWordsArr,
  ] = await Promise.all([
    fetchJson("domain_model.json", env),
    fetchJson("issue_model.json", env),
    fetchJson("acts_and_sections.json", env),
    fetchJson("issue_mappings.json", env),
    fetchJson("issue_actions_portals.json", env),
    fetchJson("stop_words.json", env),
  ]);

  const kb: KnowledgeBaseData = {
    acts: actsRaw.acts || actsRaw,
    issue_mappings: issueMappingsRaw.issues || issueMappingsRaw,
    issue_actions_portals: issueActionsRaw,
  };

  const stopWords = new Set<string>(stopWordsArr);

  cachedModels = {
    domainModel,
    issueModel,
    kb,
    stopWords,
  };

  return cachedModels;
}
