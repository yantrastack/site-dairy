import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";
import { parseEnv } from "node:util";
import base from "../vitest.config";

/* Live test of the chat with real AI models. Costs a few cents. Own database in .evals, never the real one. `pnpm --filter @site/web eval` */
const root = path.join(import.meta.dirname, ".."), dir = path.join(root, ".evals", (process.env.TAG || "main").replace(/\W/g, "-"));
fs.rmSync(dir, { recursive: true, force: true }); // every run starts from nothing
fs.mkdirSync(dir, { recursive: true });
const file = path.join(root, ".env.local"), envFile = fs.existsSync(file) ? parseEnv(fs.readFileSync(file, "utf8")) : {};
export default defineConfig({ ...base, root, test: { ...base.test, include: ["evals/*.eval.ts"], testTimeout: 600_000, hookTimeout: 300_000, fileParallelism: false,
  env: { DATA_DIR: dir, DATABASE_URL: `file:${path.join(dir, "site.db")}`, DATABASE_AUTH_TOKEN: "", APP_SECRET: "eval", B2_REGION: "", B2_KEY_ID: "", B2_APP_KEY: "", B2_BUCKET: "", FIREBASE_SERVICE_ACCOUNT: "",
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY || envFile.OPENROUTER_API_KEY || "" } } });
