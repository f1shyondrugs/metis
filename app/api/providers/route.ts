import { claudeEnrollment } from "@/server/providers/claude-code/enrollment-preflight";
import { isClaudeCliConnection } from "@/server/providers/claude-code/cli-login";
import { getVerifiedProviderCapabilities } from "@/server/providers/registry";
import { getAuthenticatedUserId, isAuthenticated } from "@/server/auth/auth";
import {
  listChatProviderConnections,
  upsertProviderConnection,
  type ProviderConnectionInput,
} from "@/server/providers/provider-connections";
import { listProviderDefinitions } from "@/server/providers/registry";
import type { ProviderAuthType } from "@/shared/model-picker/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function publicProviders() {
  return listProviderDefinitions().map((provider) => ({
    key: provider.key,
    name: provider.name,
    description: provider.description,
    kind: provider.kind,
    authTypes: provider.authTypes,
    defaultBaseUrl: provider.defaultBaseUrl,
    capabilities: getVerifiedProviderCapabilities(provider.key)?.verified ?? provider.capabilities,
    models: provider.models,
    setupHint: provider.setupHint,
  }));
}

export async function GET(req: Request) {
  if (!(await isAuthenticated(req))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const ownerId = await getAuthenticatedUserId(req);
  if (!ownerId) return Response.json({ error: "A user session is required." }, { status: 401 });
  const enrollment = await claudeEnrollment(req);
  return Response.json({
    claudeCliEnrollment: enrollment.available ? { available: true } : enrollment,
    providers: publicProviders(),
    connections: listChatProviderConnections(ownerId),
  });
}

export async function POST(req: Request) {
  if (!(await isAuthenticated(req))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const ownerId = await getAuthenticatedUserId(req);
  if (!ownerId) return Response.json({ error: "A user session is required." }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    const input: ProviderConnectionInput = {
      ...(typeof body.id === "string" ? { id: body.id } : {}),
      providerKey: typeof body.providerKey === "string" ? body.providerKey : "",
      slug: typeof body.slug === "string" ? body.slug : "",
      label: typeof body.label === "string" ? body.label : "",
      authType: body.authType as ProviderAuthType,
      ...(typeof body.baseUrl === "string" ? { baseUrl: body.baseUrl } : {}),
      ...(body.config && typeof body.config === "object" && !Array.isArray(body.config)
        ? { config: body.config as Record<string, unknown> }
        : {}),
      ...(typeof body.secret === "string" ? { secret: body.secret } : {}),
      ...(body.clearSecret === true ? { clearSecret: true } : {}),
      ...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}),
    };
    if (input.id === undefined && isClaudeCliConnection(input)) {
      const enrollment = await claudeEnrollment(req);
      if (!enrollment.available) return Response.json({ ...enrollment, error: enrollment.reason }, { status: 503 });
    }
    const connection = upsertProviderConnection(ownerId, input);
    return Response.json({ connection }, { status: input.id ? 200 : 201 });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to save provider connection." },
      { status: 400 },
    );
  }
}
