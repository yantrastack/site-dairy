import Link from "next/link";
import { notFound } from "next/navigation";
import { fmtWhen } from "@site/shared";
import { ctx } from "@/lib/ctx";
import { getAI } from "@/lib/settings";
import { chatHistory, listChats } from "@/lib/agent";
import { AppBar } from "@/components/appbar";
import { Chat } from "./chat";

export default async function Agent({ searchParams }: { searchParams: Promise<{ chat?: string }> }) {
  const { t, can, locale, user } = await ctx("agent");
  const id = Number((await searchParams).chat) || null;
  const [ai, old, msgs] = await Promise.all([getAI(), listChats(user), id ? chatHistory(user, id) : []]);
  if (!msgs) notFound();
  const sugs = locale === "te"
    ? ["ఈ రోజు ఎంత మంది పని చేశారు?", "రేపు ఏం చేయాలి?", ...(can("money") ? ["డీలర్లకు ఎంత ఇవ్వాలి?", "మేస్త్రికి ఎంత అడ్వాన్స్ ఇచ్చాం?"] : []), "ఏమేమి పెండింగ్ ఉన్నాయి?"]
    : ["What is pending?", "What should we do tomorrow?", ...(can("money") ? ["How much do we owe dealers?", "Mastri ki entha advance icham?"] : []), "What happened on site today?"];
  return (<>
    <AppBar title={t("AI helper")} locale={locale}>{id && <Link className="pill" href="/app/agent">{t("New chat")}</Link>}</AppBar>
    <main>
      {old.length > 0 && <details className="old"><summary>{t("Old chats")}</summary><div className="list">{old.map((c) => <Link key={c.id} href={`/app/agent?chat=${c.id}`} className="row" aria-current={c.id === id ? "page" : undefined}><div className="main"><div className="t">{c.title}</div><div className="m">{fmtWhen(c.updatedAt)}</div></div></Link>)}</div></details>}
      {!ai.apiKey ? <div className="card stack"><b>Add an OpenRouter key to switch on the AI helper.</b>{can("settings") ? <Link className="btn blue" href="/app/settings#ai">Open settings</Link> : <p className="note">Ask the owner to add it in Settings.</p>}</div>
        : <Chat key={id ?? "new"} id={id} initial={msgs} suggestions={sugs} locale={locale} canUpload={can("docs.upload")} />}
    </main>
  </>);
}
