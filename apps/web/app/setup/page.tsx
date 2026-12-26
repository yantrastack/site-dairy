import { redirect } from "next/navigation";
import { hashPassword, createSession, normalisePhone } from "@/lib/auth";
import { noUsers, setupCodeOk, setupCodeState, claimSetup } from "@/lib/setup";
import { Submit } from "@/components/submit";

async function createOwner(formData: FormData) {
  "use server";
  if (!(await noUsers())) redirect("/login"); // setup works exactly once
  const back = (e: string) => redirect("/setup?error=" + encodeURIComponent(e));
  if (!setupCodeOk(String(formData.get("code") ?? ""))) back("Wrong setup code.");
  const name = String(formData.get("name") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim().toLowerCase() || null;
  const phone = normalisePhone(String(formData.get("phone") ?? ""));
  const pw = String(formData.get("password") ?? "");
  if (!name || (!email && !phone)) back("Add your name and a phone or email.");
  if (pw.length < 8) back("Use a password of at least 8 characters.");
  const u = await claimSetup({ name, email, phone, passwordHash: await hashPassword(pw) });
  if (!u) redirect("/login");
  await createSession(u.id);
  redirect("/app");
}

export default async function Setup({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (!(await noUsers())) redirect("/login");
  const { error } = await searchParams;
  const code = setupCodeState();
  if (code === "missing") return (
    <div className="brand-login">
      <div className="box form"><h1>Set up Site Diary</h1>
        <div className="err" role="alert">Add a SETUP_CODE environment variable in Vercel (any long random text), redeploy, then open this page again.</div>
      </div>
    </div>
  );
  return (
    <div className="brand-login">
      <form action={createOwner} className="box form">
        <div><h1>Set up Site Diary</h1><p className="lead">Create the owner account. You can add family, engineer and site workers after this.</p></div>
        {error && <div className="err" role="alert">{error}</div>}
        {code === "required" && <div><label htmlFor="code">Setup code</label><input id="code" name="code" required autoComplete="off" /></div>}
        <div><label htmlFor="name">Your name</label><input id="name" name="name" required autoComplete="name" /></div>
        <div><label htmlFor="phone">Phone</label><input id="phone" name="phone" inputMode="tel" autoComplete="tel" /></div>
        <div><label htmlFor="email">Email</label><input id="email" name="email" type="email" autoComplete="email" /></div>
        <div><label htmlFor="pw">Password</label><input id="pw" name="password" type="password" minLength={8} required autoComplete="new-password" /></div>
        <Submit pending="Creating…">Create owner account</Submit>
      </form>
    </div>
  );
}
