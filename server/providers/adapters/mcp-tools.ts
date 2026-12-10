import { modeById } from "@/shared/contracts/modes";
import { type ToolSet } from "ai";
import { getGlobalModelSettings } from "@/server/db/db-store";
import {
  buildMcpContext,
  getMcpBridgeEnv,
  getMcpServers,
  getVerifiedWorkerGateway,
} from "@/server/runtime/mcp";
import { runtimeModeForChat } from "@/shared/contracts/runtime-mode";
import { mcpBridgeHttpTools, mcpBridgeTools } from "@/server/runtime/mcp-bridge";
import { type ProviderContext } from "@/server/providers/adapters/context";

export function providerMcpContext(context: ProviderContext) {
  const mode = modeById(
    context.job.modeId || context.chat.sessionState?.modeId,
    getGlobalModelSettings(context.job.userId).customModes || [],
  );
  return buildMcpContext({
    chatId: context.job.chatId,
    userId: context.job.userId,
    jobId: context.job.id,
    incognito: Boolean(context.job.incognito),
    automation: Boolean(context.job.automationId),
    modeId: mode.id,
    runtimeMode: runtimeModeForChat(context.chat),
    modePolicy: {
      allowedCategories: mode.allowedCategories,
      toolOverrides: mode.toolOverrides || {},
    },
    workspaceId: context.job.chatId,
    attemptId: context.job.runId || context.job.id,
    policyVersion: `mode:${mode.id}:v1`,
    allowedCategories: mode.allowedCategories,
    toolOverrides: mode.toolOverrides || {},
    childMcpGrants: { "*": ["*"] },
  });
}

export function stdioGatewayConfig(
  gateway:
    | {
        type: "stdio";
        command: string;
        args: string[];
        cwd: string;
        env: Record<string, string>;
      }
    | {
        type: "http";
        url: string;
        headers?: Record<string, string> | undefined;
      },
) {
  if (gateway.type === "http") {
    return {
      command: "npx",
      args: ["-y", "mcp-remote", gateway.url],
      env: {} as Record<string, string>,
    };
  }
  return { command: gateway.command, args: gateway.args, env: gateway.env };
}

export function modeMcpEnv(context: ProviderContext): Record<string, string> {
  // The AI-SDK/custom-provider harness executes Metis tools through its own
  // internal MCP bridge. It needs the full trusted per-run environment even
  // when native runtimes use the signed Streamable-HTTP MCP endpoint.
  return getMcpBridgeEnv(providerMcpContext(context));
}

export async function agentToolsFor(context: ProviderContext): Promise<ToolSet> {
  const mcpContext = providerMcpContext(context);
  if (context.webVerifiedIdentity) {
    const gateway = getVerifiedWorkerGateway(mcpContext, context.webVerifiedIdentity);
    // Fail closed on HTTP/lease rejection. A stdio child would inherit a
    // different OS identity and is not authorized by the web proof.
    return mcpBridgeHttpTools({url: gateway.url, headers: gateway.headers});
  }
  const env = modeMcpEnv(context);
  const connect = async (useHttp: boolean) => {
    if (useHttp) {
      const servers = getMcpServers(mcpContext);
      if (servers.gateway.type === "http") {
        return await mcpBridgeHttpTools({
          url: servers.gateway.url,
          headers: servers.gateway.headers,
        });
      }
    }
    return await mcpBridgeTools(useHttp ? env : {
      ...env,
      MCP_GATEWAY_RETRY: String(Date.now()),
    });
  };
  try {
    return await connect(true);
  } catch (first) {
    try {
      return await connect(false);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const previous = first instanceof Error ? first.message : String(first);
      throw new Error(
        `MCP gateway tools unavailable after retry (${detail}). First error: ${previous}`,
      );
    }
  }
}
