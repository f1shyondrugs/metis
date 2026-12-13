import { getAuthenticatedUserId } from "@/server/auth/auth";
import { consumeRateLimit } from "@/server/auth/rate-limit";
import { requestOriginAllowed } from "@/server/auth/request-network";
import { isHostAdmin } from "@/server/auth/user-access";
import { checkEditedPublicBaseUrl } from "@/server/settings/public-base-check";
import { getPublicBaseUrl, saveVerifiedPublicBaseUrl } from "@/server/settings/public-base-settings";
import { resolvePublicBaseUrl } from "@/shared/sharing/public-base-url";
import { validAdvancedOverrides } from "@/shared/contracts/server-advanced-options";
import { logError } from "@/server/runtime/error-logs";
import {
  advancedOptionChanges, advancedSettingsSnapshot, getAdvancedOptions, saveAdvancedOptions,
} from "@/server/settings/server-advanced-options";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(req: Request) {
  const userId = await getAuthenticatedUserId(req);
  if (!userId) return json({ error: "Unauthorized" }, 401);
  if (!isHostAdmin(userId)) return json({ error: "Only host administrators can manage server variables." }, 403);
  return json(advancedSettingsSnapshot());
}

export async function PUT(req: Request) {
  const userId = await getAuthenticatedUserId(req);
  if (!userId) return json({ error: "Unauthorized" }, 401);
  if (!isHostAdmin(userId)) return json({ error: "Only host administrators can manage server variables." }, 403);
  if (!req.headers.has("origin") || !requestOriginAllowed(req) || req.headers.get("sec-fetch-site") === "cross-site") {
    return json({ error: "Invalid origin." }, 403);
  }
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return json({ error: "Expected JSON." }, 415);
  }
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Object.keys(body).length !== 2 ||
      !("revision" in body) || typeof body.revision !== "number" || !Number.isSafeInteger(body.revision) || body.revision < 0 ||
      !("overrides" in body) || !validAdvancedOverrides(body.overrides)) {
    return json({ error: "One or more server options are invalid." }, 400);
  }
  const previous = getAdvancedOptions();
  const saved = saveAdvancedOptions(body.revision, body.overrides);
  if (!saved) {
    logError({
      level: "warn", source: "api", userId,
      message: `Server variables not saved: revision ${body.revision} is outdated (current ${previous.revision})`,
      context: { route: "admin/system/server-variables", sentRevision: body.revision, currentRevision: previous.revision },
    });
    return json({ error: "Settings changed in another session. Reload the latest values before saving.", code: "revision_conflict" }, 409);
  }
  const changes = advancedOptionChanges(previous.overrides, saved.overrides);
  if (changes.length) {
    logError({
      level: "info", source: "api", userId,
      message: `Server variables changed (revision ${previous.revision} -> ${saved.revision}): ${changes.map((change) => `${change.name} ${change.from ?? "automatic"} -> ${change.to ?? "automatic"}`).join(", ")}`,
      context: { route: "admin/system/server-variables", previousRevision: previous.revision, revision: saved.revision, changes },
    });
  }
  return json(advancedSettingsSnapshot(saved));
}

export async function POST(req: Request) {
  const userId = await getAuthenticatedUserId(req);
  if (!userId) return json({ error: "Unauthorized" }, 401);
  if (!isHostAdmin(userId)) return json({ error: "Only host administrators can manage server variables." }, 403);
  if (!req.headers.has("origin") || !requestOriginAllowed(req) || req.headers.get("sec-fetch-site") === "cross-site") {
    return json({ error: "Invalid origin." }, 403);
  }
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || !("publicUrl" in body) || typeof body.publicUrl !== "string" || body.publicUrl.length > 2048) {
    return json({ error: "Enter an HTTPS address." }, 400);
  }
  const base = resolvePublicBaseUrl(body.publicUrl);
  if (!("url" in base)) return json({ error: "Enter the full address, including https://." }, 400);
  const limit = consumeRateLimit("admin:check-public-url", 10, 60_000);
  if (!limit.allowed) return json({ error: "Too many URL checks. Wait a minute and try again." }, 429);

  const previous = JSON.stringify(getPublicBaseUrl());
  const check = await checkEditedPublicBaseUrl(base);
  if (check.state !== "verified") return json({ check });
  if ((await getAuthenticatedUserId(req)) !== userId || !isHostAdmin(userId)) {
    return json({ error: "Host administrator access is required." }, 403);
  }
  if (JSON.stringify(getPublicBaseUrl()) !== previous) {
    return json({ error: "The public address changed in another session. Reopen this page before trying again." }, 409);
  }
  saveVerifiedPublicBaseUrl(base);
  return json({ check, base });
}
