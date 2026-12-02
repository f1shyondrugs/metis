import { getAuthenticatedUserId } from "@/server/auth/auth";
import { getDatabase } from "@/server/db/sqlite";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

async function completion(request: Request, finish: boolean) {
  const ownerId = await getAuthenticatedUserId(request);
  if (!ownerId) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  // A stale UI must not apply progress after the browser switches accounts.
  // This header only checks the session identity; it never selects the owner.
  if (request.headers.get("X-Metis-Onboarding-Account") !== encodeURIComponent(ownerId)) {
    return Response.json({ error: "Account changed" }, { status: 403, headers });
  }
  const db = getDatabase();
  const key = `client-onboarding:v1:${ownerId}`;
  if (finish) {
    db.prepare("INSERT INTO settings (key, owner_id, data) VALUES (?, ?, 'true') ON CONFLICT(key) DO NOTHING")
      .run(key, ownerId);
  }
  const completed = Boolean(db.prepare("SELECT 1 FROM settings WHERE key = ? AND owner_id = ? AND data = 'true'")
    .get(key, ownerId));
  return Response.json({ completed }, { headers });
}

export function GET(request: Request) {
  return completion(request, false);
}

// Bodyless and monotonic: repeat writes are harmless, and no other settings can be changed.
export function PUT(request: Request) {
  return completion(request, true);
}
