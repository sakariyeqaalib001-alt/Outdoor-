import { timingSafeEqual } from "node:crypto";
import { runSender } from "@/server/whatsapp/sender";

/**
 * Scheduled WhatsApp campaign sender (W5, D-60, T-67). The host's scheduler calls this every minute with
 * `Authorization: Bearer <CRON_SECRET>` (Vercel Cron sends exactly this header). Without the right secret it does
 * nothing. Answers with counts only.
 */
function authorised(header: string | null): boolean {
  const secret = process.env.CRON_SECRET ?? "";
  if (secret.length < 32 || !header?.startsWith("Bearer ")) return false;
  const given = Buffer.from(header.slice("Bearer ".length));
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function GET(request: Request) {
  if (!authorised(request.headers.get("authorization"))) {
    return Response.json({ error: "unauthorised" }, { status: 401 });
  }
  return Response.json(await runSender());
}
