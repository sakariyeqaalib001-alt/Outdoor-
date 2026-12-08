import { timingSafeEqual } from "node:crypto";
import { runDueSurveySyncs } from "@/server/kobo/run";

/**
 * Scheduled survey sync for when the app is hosted (Phase 18a, T-35): the host's scheduler calls this with
 * `Authorization: Bearer <CRON_SECRET>`; it syncs the projects that are due. Without the right secret it does nothing.
 * Answers with project keys and results only (counts and error codes — never survey data).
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
  return Response.json({ runs: await runDueSurveySyncs() });
}
