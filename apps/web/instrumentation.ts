/** Off Vercel (your own computer or server) there is no cron, so the running server checks for due reminders itself. On Vercel: /api/cron/watch. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.VERCEL) return;
  const { sendDueReminders } = await import("./lib/reminders");
  setInterval(() => sendDueReminders().catch((e) => console.error("Reminders:", e)), 30_000);
}
