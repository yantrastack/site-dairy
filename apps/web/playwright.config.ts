import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const dir = path.join(import.meta.dirname, ".e2e");
const data = path.join(dir, "data");
const PORT = 3210;
const off = (...names: string[]) => Object.fromEntries(names.map((n) => [n, ""]));

/** Runs the production build against an empty database in .e2e/data, never the real .data or a cloud service. */
export default defineConfig({
  testDir: "e2e",
  outputDir: path.join(dir, "results"),
  workers: 1, // one shared SQLite database
  forbidOnly: !!process.env.CI,
  use: { ...devices["Pixel 7"], baseURL: `http://localhost:${PORT}`, locale: "en-IN", timezoneId: "Asia/Kolkata", trace: "retain-on-failure" },
  projects: [
    { name: "setup", testMatch: "setup.ts" },
    { name: "phone", testMatch: "*.spec.ts", dependencies: ["setup"] },
  ],
  webServer: {
    command: `rm -rf .e2e/data && mkdir -p .e2e/data && pnpm --filter @site/db migrate && pnpm --filter @site/db seed && pnpm exec next build && pnpm exec next start --port ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    timeout: 300_000,
    reuseExistingServer: false, // a server already on this port could be using real data
    env: {
      DATA_DIR: data, DATABASE_URL: `file:${path.join(data, "site.db")}`,
      APP_SECRET: "e2e-app-secret", SETUP_CODE: "e2e-setup-code", CRON_SECRET: "e2e-cron-secret",
      // Set to empty so .env.local or your shell can't switch on a real service.
      ...off("VERCEL", "DATABASE_AUTH_TOKEN", "OPENROUTER_API_KEY", "APP_URL", "B2_REGION", "B2_KEY_ID", "B2_APP_KEY", "B2_BUCKET",
        "FIREBASE_SERVICE_ACCOUNT", "FIREBASE_WEB_CONFIG", "FIREBASE_VAPID_KEY"),
    },
  },
});
