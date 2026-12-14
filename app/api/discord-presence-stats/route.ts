import { getAuthenticatedUserId } from "@/server/auth/auth";
import { discordDayStart, discordPresenceStats } from "@/server/account/discord-presence-stats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const ownerId = await getAuthenticatedUserId(req);
  const headers = { "Cache-Control": "private, no-store" };
  if (!ownerId) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  const todayStart = discordDayStart(new URL(req.url).searchParams.get("todayStart"));
  return Response.json(discordPresenceStats(ownerId, todayStart), { headers });
}
