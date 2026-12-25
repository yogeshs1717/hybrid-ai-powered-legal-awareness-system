import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const casesFile = path.resolve(__dirname, "../../tests/nlp_cases.json");
const casesData = JSON.parse(fs.readFileSync(casesFile, "utf8"));

const CORE_CASES = casesData.core_mva_cases as Array<{
  id: string;
  language: "en" | "hi" | "kn";
  scenario: string;
  expected_domain: string;
  expected_sections: string[];
}>;

const EDGE_CASES = casesData.edge_cases as Record<string, string>;

const ONE_PER_LANG = [
  CORE_CASES.find((c) => c.language === "en")!,
  CORE_CASES.find((c) => c.language === "hi")!,
  CORE_CASES.find((c) => c.language === "kn")!,
];

function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      errors.push(msg.text());
    }
  });
  page.on("pageerror", (err) => {
    errors.push(err.message);
  });
  return errors;
}

test.describe("LegalLens Critical User Journeys", () => {
  test("1. Loads cleanly on desktop and mobile viewports with zero console errors", async ({
    browser,
  }) => {
    // Desktop context
    const desktopContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const desktopPage = await desktopContext.newPage();
    const desktopErrors = trackConsoleErrors(desktopPage);

    await desktopPage.goto("/");
    await expect(desktopPage.getByRole("heading", { name: /LEGAL LENS/i })).toBeVisible();
    await desktopPage.goto("/analyze");
    await expect(desktopPage.getByRole("heading", { name: /LEGAL ANALYZER/i })).toBeVisible();
    await expect(desktopPage.getByLabel("Describe your situation")).toBeVisible();
    expect(desktopErrors).toEqual([]);
    await desktopContext.close();

    // Mobile context
    const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mobilePage = await mobileContext.newPage();
    const mobileErrors = trackConsoleErrors(mobilePage);

    await mobilePage.goto("/analyze");
    await expect(mobilePage.getByRole("heading", { name: /LEGAL ANALYZER/i })).toBeVisible();
    await expect(mobilePage.getByLabel("Describe your situation")).toBeVisible();
    await expect(mobilePage.getByRole("button", { name: /RUN LEGAL ANALYSIS/i })).toBeVisible();
    expect(mobileErrors).toEqual([]);
    await mobileContext.close();
  });

  for (const tc of ONE_PER_LANG) {
    test(`2. Submits ${tc.language.toUpperCase()} query -> shows English by default -> translates via top button`, async ({
      page,
    }) => {
      const errors = trackConsoleErrors(page);

      await page.goto("/analyze");
      const input = page.getByLabel("Describe your situation");
      await input.fill(tc.scenario);

      const submitBtn = page.getByRole("button", { name: /RUN LEGAL ANALYSIS/i });
      await expect(submitBtn).toBeEnabled();
      await submitBtn.click();

      // Web-first assertion: wait for results heading and verify spinner is gone
      await expect(page.getByRole("heading", { name: /ANALYSIS RESULTS/i })).toBeVisible();
      await expect(page.getByText(/STATUTORY ANALYSIS RUNNING/i)).toBeHidden();

      // Primary output MUST be in clear English by default, regardless of input language
      await expect(page.getByRole("heading", { name: /QUICK LEGAL GUIDANCE/i })).toBeVisible();
      await expect(page.getByText(/Traffic Enforcement/i)).toBeVisible();
      await expect(page.getByText(/APPLICABLE STATUTE/i).first()).toBeVisible();
      await expect(page.getByRole("note")).toBeVisible();

      if (tc.language !== "en") {
        // Collapsible "We understood" English query note appears for hi/kn inputs
        await expect(page.getByText(/We understood/i)).toBeVisible();

        // Clicking the top Translate button translates to Hindi or Kannada while keeping section numbers
        const translateTrigger = page.getByRole("button", { name: /English/i });
        await translateTrigger.click();
        const optionName = tc.language === "hi" ? /हिन्दी/ : /ಕನ್ನಡ/;
        await page.getByRole("option", { name: optionName }).click();

        const expectedScript = tc.language === "hi" ? /[\u0900-\u097F]/ : /[\u0C80-\u0CFF]/;
        await expect(page.getByRole("note")).toContainText(expectedScript);
        await expect(page.getByText(/Section 185/i).first()).toBeVisible();

        // Switching back to English restores English immediately
        await page.getByRole("button", { name: optionName }).click();
        await page.getByRole("option", { name: /English/i }).click();
        await expect(page.getByText(/Traffic Enforcement/i)).toBeVisible();
      }

      expect(errors).toEqual([]);
    });
  }

  test("3. Empty and invalid queries show clear user-facing validation and fallback messages", async ({
    page,
  }) => {
    await page.goto("/analyze");

    const input = page.getByLabel("Describe your situation");
    const submitBtn = page.getByRole("button", { name: /RUN LEGAL ANALYSIS/i });

    // Empty query keeps submit disabled
    await expect(input).toHaveValue("");
    await expect(submitBtn).toBeDisabled();

    // Too-short query (<20 chars) triggers inline validation message
    await input.fill(EDGE_CASES.too_short);
    await expect(page.getByText(/more characters needed/i)).toBeVisible();
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(submitBtn).toBeDisabled();

    // Gibberish query (>=20 chars) triggers server-side safe fallback card
    await input.fill(EDGE_CASES.gibberish);
    await expect(submitBtn).toBeEnabled();
    await submitBtn.click();

    await expect(
      page.getByRole("heading", { name: /Please enter a valid legal scenario or dispute/i })
    ).toBeVisible();
    await expect(page.getByText(/LEGAL SCENARIO NOT RECOGNIZED/i)).toBeVisible();
  });
});
