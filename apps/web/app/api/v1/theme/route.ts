import { getTheme } from "@/lib/settings";

/** The site theme for the phone app. Public: it is only colors, and the sign-in screen needs it too. */
export async function GET() {
  return Response.json(await getTheme(), { headers: { "Cache-Control": "no-store" } });
}
