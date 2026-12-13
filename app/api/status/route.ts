import { getAuthenticatedUser } from "@/server/auth/auth";
import { checkGatewayHealth } from "@/server/runtime/mcp";
import { listChatProviderConnections } from "@/server/providers/provider-connections";
import { getUserAgentCwd } from "@/server/runtime/mcp";
import { getSetupStatus } from "@/server/auth/setup";
import { readWorkerHeartbeat } from "@/server/runtime/worker-health";
import { isHostAdmin } from "@/server/auth/user-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await getAuthenticatedUser(req);
  const authed = Boolean(user);
  const gateway = await checkGatewayHealth();
  const worker = readWorkerHeartbeat();
  const ownerId = user?.id ?? null;
  const connections = ownerId ? listChatProviderConnections(ownerId) : [];
  const hasCursorSdkConnection = connections.some(
    (connection) => connection.providerKey === "cursor" && connection.enabled && connection.hasSecret,
  );

  return Response.json({
    authenticated: authed,
    username: user?.username,
    userId: user?.id,
    draftOwnerId: user?.id,
    agentCwd: ownerId ? getUserAgentCwd(ownerId) : undefined,
    cursorSdkConfigured: hasCursorSdkConnection,
    isHostAdmin: Boolean(ownerId && isHostAdmin(ownerId)),
    setup: getSetupStatus(ownerId ?? undefined),
    providers: connections.map((connection) => ({
      id: connection.id,
      providerKey: connection.providerKey,
      label: connection.label,
      enabled: connection.enabled,
      hasSecret: connection.hasSecret,
      lastCheckedAt: connection.lastCheckedAt,
      lastError: connection.lastError,
    })),
    mcp: gateway,
    worker,
  }, { status: worker.ok ? 200 : 503 });
}
