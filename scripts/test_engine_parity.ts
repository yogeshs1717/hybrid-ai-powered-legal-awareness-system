import { loadModels } from "../worker/modelDataLoader.ts";
import { predictDomain } from "../worker/classifier.ts";
import { detectIssue } from "../worker/issueDetector.ts";
import { retrieveLegalIntelligence } from "../worker/legalEngine.ts";
import { buildAnalyzeResponse } from "../worker/responseBuilder.ts";

async function main() {
  console.log("Loading models and knowledge base...");
  const { domainModel, issueModel, kb, stopWords } = await loadModels();
  console.log("Models loaded successfully!");

  const testCases = [
    {
      scenario:
        "Someone called pretending to be bank staff and asked for OTP, then money was deducted",
      expectedDomain: "cyber_fraud",
      expectedIssue: "otp_fraud",
    },
    {
      scenario:
        "I bought a refrigerator from an online website but it was delivered broken and customer care refused replacement",
      expectedDomain: "consumer_issues",
    },
    {
      scenario:
        "Traffic police officer stopped my two wheeler and seized my vehicle without giving any challan or receipt",
      expectedDomain: "traffic_enforcement",
    },
    {
      scenario:
        "My employer has not paid my salary for the last three months despite repeated requests",
      expectedDomain: "workplace_wage",
    },
    {
      scenario:
        "Vendor signed an agreement to supply raw material by 15th but failed to deliver causing loss",
      expectedDomain: "contractual_disputes",
    },
  ];

  console.log("\nRunning test cases through TypeScript engine:");
  let passed = 0;

  for (const tc of testCases) {
    const domainPred = predictDomain(tc.scenario, domainModel, stopWords);
    const issueDet = detectIssue(
      tc.scenario,
      domainPred.domain_id,
      issueModel,
      kb.issue_mappings,
      stopWords,
    );
    const intelligence = retrieveLegalIntelligence(
      issueDet?.issue_id || null,
      tc.scenario,
      kb,
    );
    const response = buildAnalyzeResponse(
      "test-req-1",
      tc.scenario,
      domainPred,
      issueDet,
      intelligence,
    );

    const domainMatch = domainPred.domain_id === tc.expectedDomain;
    const issueMatch = !tc.expectedIssue || issueDet?.issue_id === tc.expectedIssue;

    console.log(`\nScenario: "${tc.scenario.slice(0, 50)}..."`);
    console.log(`  Domain: ${domainPred.domain_id} (conf: ${(domainPred.confidence * 100).toFixed(1)}%) -> ${domainMatch ? "MATCH" : "FAIL"}`);
    console.log(`  Issue: ${issueDet?.display_name || "None"} (${issueDet?.issue_id}) (sim: ${issueDet?.similarity_score.toFixed(3)}) -> ${issueMatch ? "MATCH" : "FAIL"}`);
    console.log(`  Provisions: ${intelligence.legal_provisions.length} provisions`);
    console.log(`  Action Steps: ${intelligence.action_steps.length} steps`);
    console.log(`  Portals: ${intelligence.portals.length} portals`);

    if (domainMatch && issueMatch && intelligence.legal_provisions.length > 0) {
      passed++;
    }
  }

  console.log(`\n================================`);
  console.log(`Results: ${passed} / ${testCases.length} test cases passed!`);
  console.log(`================================`);

  if (passed !== testCases.length) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
