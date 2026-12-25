import { defineConfig, chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

function resolveChromiumExecutable(): string | undefined {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  const defaultPath = chromium.executablePath();
  if (fs.existsSync(defaultPath)) {
    return defaultPath;
  }
  const home = process.env.HOME || "";
  const cacheDir = path.join(home, ".cache", "ms-playwright");
  if (fs.existsSync(cacheDir)) {
    const entries = fs.readdirSync(cacheDir).filter((d) => d.startsWith("chromium-"));
    for (const dir of entries) {
      const candidate = path.join(cacheDir, dir, "chrome-linux64", "chrome");
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }
  for (const sysPath of ["/usr/bin/chromium", "/usr/bin/google-chrome"]) {
    if (fs.existsSync(sysPath)) {
      return sysPath;
    }
  }
  return undefined;
}

const baseURL = process.env.E2E_BASE_URL || "http://127.0.0.1:3000";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 1,
  timeout: 30_000,
  expect: {
    timeout: 15_000,
  },
  reporter: [["list"]],
  use: {
    baseURL,
    headless: true,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    launchOptions: {
      executablePath: resolveChromiumExecutable(),
    },
  },
});
