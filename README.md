# Site Diary

Our G+1 house build in Warangal, in one app for phone and desktop: daily updates with photos, workers' in/out times, bills read by AI, dealer accounts (khata) with credit, part payments and returns, permissions, builder quotes compared line by line, purchases, the home loan, and an AI helper on the web and on Telegram. Telugu and English.

Plan and UI prototype: [docs/plan.html](docs/plan.html), [docs/mobile-app.html](docs/mobile-app.html). Android + iOS app and PWA plan: [docs/mobile-native-plan.html](docs/mobile-native-plan.html).

## Run it on your computer

Needs Node 22+ and pnpm.

```bash
pnpm install
pnpm db:migrate
pnpm db:seed            # stages, permit checklist, Quote A and Quote B (46 lines each)
pnpm dev                # http://localhost:3000
```

The first visit asks you to create the owner account. Everything is stored in `.data/` at the repo root: `site.db` (SQLite), `uploads/` and `app-secret`. It is git-ignored, so back it up.

To try the app with sample data, run `pnpm --filter @site/db exec tsx src/seed.ts --demo` on an **empty** database instead. It adds sample dealers, bills, workers and two sign-ins you can use to compare roles. The sign-ins are listed at the bottom of `packages/db/src/seed.ts`. Never run `--demo` against the real database.

Checks: `pnpm typecheck`, `pnpm test`, `pnpm build`.

End-to-end tests: `pnpm test:e2e` (first time: `pnpm --filter @site/web exec playwright install chromium`). They build the app and run it on port 3210 with an empty database in `apps/web/.e2e`, so your own `.data/` is never touched. Tests are in `apps/web/e2e`.

AI score sheet: `cd apps/web && TAG=chat EVAL=chat pnpm eval` (also `papers`, `read`, `drawings`, `search`). It uses the OpenRouter key in `apps/web/.env.local`, its own sample database, and writes `apps/web/.evals/<TAG>/report.json`. Run it after changing a model or the helper's instructions.

**Mobile app** (`apps/mobile`, Expo): `cd apps/mobile && pnpm exec expo run:ios` (or `run:android`) builds and installs a development build, then `pnpm start` serves it. On macOS, set `LANG=en_US.UTF-8` first or CocoaPods fails. Expo Go does not work: the app uses Bluetooth (site beacon), which needs a development build. In development the app talks to `http://<your computer>:3000`; set `EXPO_PUBLIC_API_URL` for a deployed server, or change it on the sign-in screen.

What the app adds over the web: camera photos and videos tagged with location, an offline outbox (everything saved on the phone first and sent when online, never twice), attendance with proof from the site beacon or GPS, reminders at a time or a place, push alerts, an Excel editor, compass, spirit level and a measurement log. Payments are online only on purpose.

**PWA:** the web app installs from More → Install app (Android/desktop) or Share → Add to Home Screen (iPhone), has an offline page and push alerts (Web Push keys are made on first use, or set `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`; or use Firebase, see [below](#reminders-and-alerts)).

**Site boards (ESP32):** see [apps/firmware](apps/firmware/README.md). Settings → Site devices gives each board a key.

## How it is organised

```
apps/web            Next.js 16 app (UI + server actions + API routes)
  app/app/*         one folder per screen: daily, workers, money, bills, docs, permits, quotes, purchases, loan, agent, settings…
  app/api/          files (signed-in only), telegram (webhook), cron/[job] (evening summary, device watch, reminders)
  app/api/v1/       JSON API for the phone app (Bearer token) and the PWA (cookie): lib/api.ts adds sign-in, permission, errors, Idempotency-Key
  lib/site.ts       the shared commands (daily, attendance, problems, purchases, measurements) used by server actions and the API
  lib/nav.ts        every screen, once: adding a screen = one line here + its folder
  lib/agent-tools   the AI helper's tools; each has a permission, so the helper only sees what the person may see
  lib/agent.ts      main helper and specialists; lib/drafts.ts the Save cards and their checks; lib/memory.ts search by meaning; lib/read.ts files sent in chat
  evals/            52 questions, sample bills and drawings, scored against the real AI (costs a few rupees a run)
  proxy.ts          sends signed-out visitors to /login (every page still checks on the server)
apps/mobile         Expo (React Native) app for Android and iOS; screens in src/app (Expo Router), outbox/push/beacon in src/lib
apps/firmware       ESP32 sketches: site watcher (power/internet/camera heartbeat, snapshots) and Bluetooth beacon
packages/shared     pure TypeScript used by web and app: permissions (roles, "hide money"), money maths, formatting, folders, zod input schemas
packages/i18n       English/Telugu dictionary
packages/db         Drizzle schema, migrations, seed (SQLite locally, Turso on Vercel)
packages/ai         OpenRouter client, agent loop with tools, document reader (bills, permits, handwritten quotes, plans), embeddings, voice transcription
```

**Adding a feature:** a table in `packages/db/src/schema.ts` → `pnpm db:generate` → a folder in `apps/web/app/app/<name>` → one line in `lib/nav.ts` → optional AI tools in `lib/agent-tools.ts`.

**Roles:** owner, family, site engineer, mastri, mason, watchman, relative (viewer). The owner sets each person's role in Settings → People and can turn on *Hide money* (no ₹ anywhere, including the AI helper and Telegram) and *Uploads need review* (their uploads wait in the Inbox).

**Bills:** photograph a bill → the AI reads dealer, bill number, date, items and total → a family member checks it on the review screen → saving creates the bill, its lines and the dealer's khata entries in one step. It warns when the lines don't add up to the total and blocks saving the same dealer's bill number twice.

## AI and Telegram

- **AI helper** (web, phone app, Telegram): one main helper asks four specialists (money, papers, site, design). Send a bill, paper, DXF, IFC, PDF plan, photo or question in Telugu, English or a mix. It makes a card, asks for what is missing, warns about doubts (wrong total, duplicate bill, odd rate), and nothing is saved until someone who may do so taps Save. How it works and test results: [docs/agent-plan.html](docs/agent-plan.html).
- Settings → AI: paste an OpenRouter key and choose models. The defaults are cheap ones, picked by test: `anthropic/claude-haiku-5.5` (chat), `google/gemma-4-31b-it` (specialists), `google/gemini-3.5-flash-lite` (reading papers), `google/gemini-3.8-flash` (second reading when something looks wrong, plans, voice notes) and `qwen/qwen3-embedding-8b` (search by meaning). A monthly limit stops AI calls when it is reached. A local OpenAI-style server (for example Ollama) can be used instead by changing the AI address. Keys are stored encrypted with `APP_SECRET`. The optional web search switch lets the helper look up current market prices.
- Settings → Telegram: create a bot with @BotFather and paste its token. This needs an https address, so it works after deploying. Each person then opens More → Connect Telegram and sends `/link 123456` to the bot. The bot handles `/today`, `/dues`, questions, photos (write "bill" in the caption to have it read as a bill) and voice notes.
- Every evening at 7 pm IST, Vercel Cron sends the day's summary to linked owner, family and engineer accounts.

## Deploy on Vercel

1. Create a Turso database: `turso db create site-diary`. Get its URL and a **database** token (`turso db tokens create site-diary`), not a platform API token.
2. Create a private Backblaze B2 bucket and an application key restricted to it (Read and Write). The master key does not work with the S3 API.
3. Import this repo in Vercel and set **Root Directory = `apps/web`**. Vercel detects Turborepo and pnpm.
4. Add the environment variables from [.env.example](.env.example).
5. Run the migrations against Turso once, from your computer:
   ```bash
   DATABASE_URL=libsql://… DATABASE_AUTH_TOKEN=… pnpm db:migrate
   DATABASE_URL=libsql://… DATABASE_AUTH_TOKEN=… pnpm db:seed
   ```
6. Set `SETUP_CODE` in Vercel (any long random text). Open the site, enter that code to create the owner account, then connect the Telegram bot in Settings.
7. Reminders in browsers and alerts for site boards: Vercel Hobby runs cron only once a day, so add a free [cron-job.org](https://cron-job.org) job calling `https://<site>/api/cron/watch` every minute with header `Authorization: Bearer <CRON_SECRET>`. How often it runs is how late a browser reminder can be. Off Vercel the server checks by itself every 30 seconds.

## Reminders and alerts

Each person has their own reminders (More → Reminders, on the web and in the app).

- **At a time:** the phone app schedules them itself, so they ring with no signal. Browsers get a push from the server. A phone tells the server which reminders it holds, so nobody gets the same one twice from one device. A reminder added on the web reaches the phone when the app is next opened; until then the server pushes it to the phone, if Firebase is set up.
- **At a place (phone app only):** rings once on arriving within about 150 m, or on leaving, also with the app closed. Needs location "Always". Set the site once in Settings → Project → Site location, or use "where I am now". Android may stop watching when the app is force-closed.

**How alerts are sent** (`lib/push.ts`, one `notify()` for everything): each phone or browser has one row in `push_subscriptions` and gets each alert one way. With Firebase set up, new registrations use Firebase Cloud Messaging; without it, browsers use Web Push and phones use Expo push if `eas init` was run. Browsers that turned alerts on before Firebase keep working with Web Push.

**Set up Firebase** (free, optional):

1. Create a project at [console.firebase.google.com](https://console.firebase.google.com). Add three apps: Web, Android (`com.sitediary.app`) and iOS (`com.sitediary.app`).
2. Server: set `FIREBASE_SERVICE_ACCOUNT`, `FIREBASE_WEB_CONFIG` and `FIREBASE_VAPID_KEY` (see [.env.example](.env.example); locally in `apps/web/.env.local`) and restart.
3. Phone app: put `google-services.json` and `GoogleService-Info.plist` in `apps/mobile/` (git-ignored). On EAS, upload them as file variables named `GOOGLE_SERVICES_JSON` and `GOOGLE_SERVICE_INFO_PLIST`.
4. iPhone: in the Apple Developer account create an APNs key (.p8) and upload it in Firebase → Project settings → Cloud Messaging. Needs the paid Apple Developer Program.
5. Build the app again: `cd apps/mobile && pnpm exec expo prebuild --clean && pnpm exec expo run:ios --device` (or `run:android`). Then open More → Turn on alerts on each phone and browser.

## Built without extra frameworks (on purpose)

Auth, the OpenRouter client, the Telegram client and translations are small files in this repo, not libraries:

- **Auth:** scrypt hashes, database sessions and lockout after 5 wrong tries; phone + PIN for site workers.
- **OpenRouter client:** plain `fetch`.
- **Telegram client:** plain `fetch`.
- **Translations:** a simple dictionary.

This means fewer moving parts and no version churn. Swap any of them in later if you need more.

## House plan & material estimate

`scripts/house_estimate.py` holds the rooms, doors, windows and material quantities read from the architect's drawing (ground floor as stilt, first floor 2BHK + 1BHK). Running `python3 scripts/house_estimate.py` (needs `openpyxl`) writes `apps/web/lib/house/estimate.json` for the app (House plan, Materials & cost, Quote request) and `house-estimate.xlsx` (amounts are Excel formulas, so you can change rates there). Edit the script, not the JSON.
