import { redirect } from "next/navigation";
import { db, users, count } from "@site/db";
import { getUser, login } from "@/lib/auth";
import { Submit } from "@/components/submit";

async function signIn(formData: FormData) {
  "use server";
  const r = await login(String(formData.get("id") ?? ""), String(formData.get("password") ?? ""));
  if (!r.ok) redirect(`/login?error=${encodeURIComponent(r.error)}`);
  redirect("/app");
}

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await getUser()) redirect("/app");
  const n = (await db.select({ n: count() }).from(users).get())?.n ?? 0;
  if (n === 0) redirect("/setup");
  const { error } = await searchParams;
  return (
    <div className="brand-login">
      <form action={signIn} className="box form">
        <div>
          <h1>Site Diary</h1>
          <p className="lead">Our house build. ఇంటి నిర్మాణం.</p>
        </div>
        {error && <div className="err" role="alert">{error}</div>}
        <div><label htmlFor="id">Phone or email / ఫోన్</label><input id="id" name="id" autoComplete="username" inputMode="email" required /></div>
        <div><label htmlFor="pw">Password or PIN / PIN</label><input id="pw" name="password" type="password" autoComplete="current-password" required /></div>
        <Submit pending="Signing in…">Sign in</Submit>
        <p className="note">Site workers sign in with their phone number and the PIN the owner gave them.</p>
      </form>
    </div>
  );
}
