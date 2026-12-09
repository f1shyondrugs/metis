import { getAuthenticatedUserId } from "@/server/auth/auth";
import {
  getUsageDisplayPreferences,
  setUsageDisplayPreference,
  UsageDisplayPreferenceError,
} from "@/server/account/usage-display-preferences";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export async function GET(req: Request) {
  const ownerId = await getAuthenticatedUserId(req);
  if (!ownerId) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  return Response.json({ preferences: getUsageDisplayPreferences(ownerId) }, { headers });
}

export async function PUT(req: Request) {
  const ownerId = await getAuthenticatedUserId(req);
  if (!ownerId) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  const origin = req.headers.get("origin");
  if ((origin && new URL(origin).host !== (req.headers.get("host") || new URL(req.url).host)) ||
      req.headers.get("sec-fetch-site") === "cross-site" ||
      !req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return Response.json({ error: "A same-origin JSON request is required." }, { status: 403, headers });
  }
  try {
    const body = (await req.json()) as { providerKey?: unknown; windowLabel?: unknown };
    return Response.json({ preferences: setUsageDisplayPreference(ownerId, body.providerKey, body.windowLabel ?? null) }, { headers });
  } catch (error) {
    if (error instanceof UsageDisplayPreferenceError) {
      return Response.json({ error: error.message }, { status: error.status, headers });
    }
    return Response.json({ error: "The limit choice could not be saved." }, { status: 400, headers });
  }
}
