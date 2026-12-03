import { getAuthenticatedUserId } from "@/server/auth/auth";
import { createNotification, getNotificationFeed, setNotificationPrefs, notificationDeliverySummary } from "@/server/account/notification-store";
import { listRemoteClients } from "@/server/devices/remote-clients";
import { notificationCapability } from "@/server/account/notification-remote";
import { requestOriginAllowed } from "@/server/auth/request-network";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const response = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
export async function GET(req: Request) {
  const ownerId = await getAuthenticatedUserId(req);
  if (!ownerId) return response({ error: "Unauthorized" }, 401);
  const after = new URL(req.url).searchParams.get("after");
  if (after !== null && (!/^[0-9]+$/.test(after) || !Number.isSafeInteger(Number(after)))) return response({error:"Invalid cursor"},400);
  return response({ ...getNotificationFeed(ownerId, after === null ? undefined : Number(after)),
    clients: listRemoteClients(ownerId).map(client => ({ id:client.id, name:client.name, status:client.status, nativeNotifications:notificationCapability(client.id,ownerId) })) });
}
export async function PATCH(req: Request) {
  const ownerId = await getAuthenticatedUserId(req);
  if (!ownerId) return response({ error: "Unauthorized" },401);
  try {
    const input: unknown = await req.json();
    if (input && typeof input === "object" && Object.hasOwn(input, "sleepMode") &&
        (!requestOriginAllowed(req) || req.headers.get("sec-fetch-site") === "cross-site")) {
      return response({error:"Invalid origin"},403);
    }
    return response({prefs:setNotificationPrefs(ownerId,input)});
  } catch { return response({error:"Invalid preferences or unavailable remote client"},400); }
}
export async function POST(req: Request) {
  const ownerId = await getAuthenticatedUserId(req);
  if (!ownerId) return response({error:"Unauthorized"},401);
  try { const notification = createNotification(ownerId,await req.json()); return response({notification,delivery:notificationDeliverySummary(ownerId,notification.id)},201); }
  catch { return response({error:"Invalid notification or unavailable chat"},400); }
}
