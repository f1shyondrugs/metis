import fs from "node:fs";
import {activeMcpEndpoint} from "@/server/runtime/mcp-active-endpoint";
import { getDatabase } from "@/server/db/sqlite";
import path from "node:path";
import { signTrustedMcpSession } from "@/packages/mcp-gateway/src/policy/session-token.mjs";
import {
  capabilityManifestHash,
  createCapabilityManifest,
  persistCapabilityManifest,
  type CapabilityCategory,
} from "@/server/providers/capabilities";
import { config } from "@/server/runtime/config";
import { normalizeRuntimeMode } from "@/shared/contracts/runtime-mode";
import { getUserAccess, getUserExecutionIdentity, isHostAdmin, requireUserExecutionIdentity, type UserExecutionIdentity } from "@/server/auth/user-access";
export { getUserExecutionIdentity } from "@/server/auth/user-access";

export type McpServerMap = Record<
  string,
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
      headers?: Record<string, string>;
    }
>;

export type TrustedMcpSessionClaims = {
  v: 1;
  exp: number;
  chatId?: string;
  userId: string;
  jobId?: string;
  workerId?: string;
  leaseToken?: string;
  incognito?: boolean;
  automation?: boolean;
  modeId?: string;
  runtimeMode?: string;
  modePolicy?: string;
  compressionEnabled?: boolean;
  compressionMode?: string;
  compressionToolResults?: boolean;
  capabilityManifest?: string;
  capabilityHash?: string;
  osUsername: string;
  uid: number;
  gid: number;
  workspaceRoot: string;
  home: string;
  rootMappingAuthorized?: boolean;
  allowRoot: boolean;
  isHostAdmin: boolean;
  trustedInternal: true;
};


export type McpContext = {
  chatId?: string;
  userId?: string;
  jobId?: string;
  incognito?: boolean;
  automation?: boolean;
  modeId?: string;
  runtimeMode?: string;
  modePolicy?: string;
  compressionEnabled?: boolean;
  compressionMode?: string;
  compressionToolResults?: boolean;
  capabilityManifest?: string;
  capabilityHash?: string;
};

export function buildMcpContext(input: {
  chatId?: string;
  userId?: string;
  jobId?: string;
  incognito?: boolean;
  automation?: boolean;
  modeId?: string;
  runtimeMode?: string;
  modePolicy?: string | { allowedCategories: unknown; toolOverrides?: unknown };
  compressionEnabled?: boolean;
  compressionMode?: string;
  compressionToolResults?: boolean;
  workspaceId?: string;
  attemptId?: string;
  policyVersion?: string;
  allowedCategories?: readonly CapabilityCategory[];
  toolOverrides?: Record<string, boolean>;
  childMcpGrants?: Record<string, readonly string[]>;
}): McpContext {
  const modePolicy = typeof input.modePolicy === "string"
    ? input.modePolicy
    : input.modePolicy
      ? JSON.stringify({
          allowedCategories: input.modePolicy.allowedCategories,
          toolOverrides: input.modePolicy.toolOverrides || {},
        })
      : undefined;
  const capabilityManifest = input.userId && input.jobId
    ? createCapabilityManifest({
        ownerId: input.userId,
        workspaceId: input.workspaceId || input.chatId || "default",
        runId: input.jobId,
        attemptId: input.attemptId,
        policyVersion: input.policyVersion,
        allowedCategories: input.allowedCategories || [],
        toolOverrides: input.toolOverrides,
        childMcpGrants: input.childMcpGrants,
      })
    : undefined;
  const durableManifest = capabilityManifest
    ? persistCapabilityManifest(capabilityManifest)
    : undefined;
  return {
    chatId: input.chatId,
    userId: input.userId,
    jobId: input.jobId,
    incognito: input.incognito,
    automation: input.automation,
    modeId: input.modeId,
    runtimeMode: normalizeRuntimeMode(input.runtimeMode),
    modePolicy,
    compressionEnabled: input.compressionEnabled,
    compressionMode: input.compressionMode,
    compressionToolResults: input.compressionToolResults,
    ...(durableManifest
      ? {
          capabilityManifest: JSON.stringify(durableManifest),
          capabilityHash: capabilityManifestHash(durableManifest),
        }
      : {}),
  };
}

export function getMcpBridgeEnv(context: McpContext = {}): Record<string, string> {
  if (!context.userId?.trim()) {
    throw new Error("Agent tools require an authenticated account with an OS user mapping.");
  }
  const identity = requireUserExecutionIdentity(context.userId);
  const agentCwd = getUserAgentCwd(context.userId);
  return Object.fromEntries(
    Object.entries({
      ...process.env,
      HOME: identity.home || process.env.HOME,
      MCP_CHAT_ID: context.chatId,
      MCP_USER_ID: context.userId,
      MCP_JOB_ID: context.jobId,
      MCP_INCOGNITO: context.incognito ? "1" : undefined,
      MCP_AUTOMATION: context.automation ? "1" : undefined,
      MCP_MODE_ID: context.modeId,
      AI_CHAT_RUNTIME_MODE: context.runtimeMode,
      MCP_MODE_POLICY: context.modePolicy,
      MCP_COMPRESSION_ENABLED: context.compressionEnabled ? "1" : undefined,
      MCP_COMPRESSION_MODE: context.compressionMode,
      MCP_COMPRESSION_TOOL_RESULTS: context.compressionToolResults === false ? "0" : "1",
      MCP_CAPABILITY_MANIFEST: context.capabilityManifest,
      MCP_CAPABILITY_HASH: context.capabilityHash,
      MCP_AGENT_CWD: agentCwd,
      AI_CHAT_INTERNAL_ORIGIN: config.internalOrigin,
      AI_CHAT_PUBLIC_URL: config.publicUrl,
      AI_CHAT_INTERNAL_URL: config.internalUrl,
      AI_CHAT_WORKSPACE_URL: config.workspaceUrl,
      AI_CHAT_CHAT_URL: config.chatUrl,
      AI_CHAT_NOTES_URL: config.notesUrl,
      AI_CHAT_MEMORY_URL: config.memoryUrl,
      AI_CHAT_BROWSER_URL: config.browserUrl,
      AI_CHAT_AGENT_STATE_URL: config.agentStateUrl,
      AI_CHAT_SUBAGENT_URL: config.subagentUrl,
      AI_CHAT_AUTOMATION_URL: config.automationUrl,
      AI_CHAT_FILE_URL: config.fileUrl,
      MCP_OS_USERNAME: identity.username,
      MCP_OS_UID: String(identity.uid),
      MCP_OS_GID: String(identity.gid),
      MCP_ROOT_MAPPING_AUTHORIZED: identity.uid === 0 ? "1" : "0",
      MCP_ALLOW_ROOT_AGENTS: identity.uid === 0 && config.allowRootAgents ? "1" : "0",
      MCP_IS_HOST_ADMIN: isHostAdmin(context.userId) ? "1" : "0",
    }).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
}

function restrictTeamTools(context: McpContext) {
  const teamChat = config.databasePath && context.chatId ? (() => { try { return getDatabase().prepare("SELECT 1 FROM project_agents WHERE chat_id = ? AND owner_id = ?").get(context.chatId, context.userId!); } catch { return null; } })() : null;
  if (teamChat) {
    const policy = JSON.parse(context.modePolicy || "{}");
    context.modePolicy = JSON.stringify({ ...policy, toolOverrides: { ...policy.toolOverrides, delegate_subagent: false, subchat_send: false, subchat_configure: false } });
  }
  return context;
}

// Internal native agent runtimes use the already-running Streamable HTTP gateway.
function signedHttpGateway(context: McpContext, identity: UserExecutionIdentity, agentCwd: string): McpServerMap | null {
  if (
    context.userId && config.mcpBearerToken && config.mcpPublicUrl &&
    typeof identity.uid === "number" && typeof identity.gid === "number"
  ) {
    const token = signTrustedMcpSession({
      v: 1,
      exp: Date.now() + 12 * 60 * 60 * 1000,
      ...(context.chatId ? { chatId: context.chatId } : {}),
      userId: context.userId,
      ...(context.jobId ? { jobId: context.jobId } : {}),
      ...(process.env.AI_CHAT_WORKER_ID?.trim() ? { workerId: process.env.AI_CHAT_WORKER_ID.trim() } : {}),
      ...(process.env.AI_CHAT_JOB_LEASE_TOKEN?.trim() ? { leaseToken: process.env.AI_CHAT_JOB_LEASE_TOKEN.trim() } : {}),
      ...(context.incognito ? { incognito: true } : {}),
      ...(context.automation ? { automation: true } : {}),
      ...(context.modeId ? { modeId: context.modeId } : {}),
      ...(context.runtimeMode ? { runtimeMode: context.runtimeMode } : {}),
      ...(context.modePolicy ? { modePolicy: context.modePolicy } : {}),
      ...(context.compressionEnabled ? { compressionEnabled: true } : {}),
      ...(context.compressionMode ? { compressionMode: context.compressionMode } : {}),
      ...(context.compressionToolResults !== undefined
        ? { compressionToolResults: context.compressionToolResults }
        : {}),
      ...(context.capabilityManifest ? { capabilityManifest: context.capabilityManifest } : {}),
      ...(context.capabilityHash ? { capabilityHash: context.capabilityHash } : {}),
      osUsername: identity.username,
      uid: identity.uid,
      gid: identity.gid,
      workspaceRoot: agentCwd,
      home: identity.home || process.env.HOME || agentCwd,
      rootMappingAuthorized: identity.uid === 0, allowRoot: identity.uid === 0 && config.allowRootAgents,
      isHostAdmin: isHostAdmin(context.userId),
      trustedInternal: true,
    }, config.mcpBearerToken);
    return {
      gateway: {
        type: "http",
        url: `${activeMcpEndpoint(config.mcpStateDir,config.mcpPublicUrl).replace(/\/+$/, "")}/mcp`,
        headers: { Authorization: `Bearer ${token}` },
      },
    };
  }

  return null;
}

/** Only trusted worker code calls this after receiving the lease-bound web proof. */
export function getVerifiedWorkerGateway(context: McpContext, identity: UserExecutionIdentity): McpServerMap["gateway"] & {type: "http"} {
  const session = signedHttpGateway(restrictTeamTools({...context}), identity, identity.workspaceRoot)?.gateway;
  if (!session || session.type !== "http") throw Error("The unprivileged worker requires the signed HTTP gateway.");
  return session;
}

export function getMcpServers(context: McpContext = {}): McpServerMap {
  if (!context.userId?.trim()) {
    throw new Error("Agent tools require an authenticated account with an OS user mapping.");
  }
  const identity = requireUserExecutionIdentity(context.userId);
  const agentCwd = getUserAgentCwd(context.userId);
  const signed = signedHttpGateway(restrictTeamTools(context), identity, agentCwd);
  if (signed) return signed;
  const appRoot = config.root;
  const env = getMcpBridgeEnv(context);
  // Safe fallback for development installs without a configured MCP bearer.
  return {
    gateway: {
      type: "stdio",
      command: process.execPath,
      args: [
        path.join(appRoot, "server", "runtime", "run-user-mcp.mjs"),
        process.env.AI_CHAT_INTERNAL_MCP_SERVER?.trim() ||
          path.join(appRoot, "server", "runtime", "internal-mcp-server.mjs"),
      ],
      cwd: appRoot,
      env,
    },
  };
}

export function getAgentCwd(userId?: string): string {
  return userId ? getUserAgentCwd(userId) : config.agentCwd;
}

export function getUserAgentCwd(userId?: string): string {
  const workspace = getUserAccess(userId).workspaceRoot;
  const filesystemRoot = workspace === path.parse(workspace).root;
  // Selecting / (or a Windows drive root) must never provision or chown the volume.
  if (!filesystemRoot) fs.mkdirSync(workspace, { recursive: true });
  const identity = getUserExecutionIdentity(userId);
  if (!filesystemRoot && identity && typeof identity.uid === "number" && typeof identity.gid === "number") {
    try {
      fs.chownSync(workspace, identity.uid, identity.gid);
    } catch {
      // The service may lack permission to chown an already-owned home directory.
    }
  }
  return workspace;
}

export async function checkGatewayHealth(): Promise<{
  ok: boolean;
  url: string;
  detail: string;
  checks?: Record<string, { ok: boolean; url: string; detail: string }>;
}> {
  const checks = Object.fromEntries(
    await Promise.all(
      [
        ["gateway", `${config.mcpPublicUrl.replace(/\/+$/, "")}/health`],
        ["workspace", config.workspaceUrl],
        ["chat", config.chatUrl],
        ["subagent", config.subagentUrl],
        ["agentState", config.agentStateUrl],
      ].map(async ([name, url]) => {
        try {
          const response = await fetch(url, {
            headers: config.mcpBearerToken
              ? { Authorization: `Bearer ${config.mcpBearerToken}` }
              : undefined,
            signal: AbortSignal.timeout(2_000),
          });
          const contentType = response.headers.get("content-type") || "";
          const body = await response.text();
          const validBody = !/^text\/html\b/i.test(contentType) && !/^\s*<!doctype html/i.test(body);
          // Gateway /health returns JSON { ok, name } — surface an explicit ok:false.
          let bodyOk = true;
          let gatewayName = "";
          if (name === "gateway") {
            try {
              const parsed = JSON.parse(body) as { ok?: boolean; name?: string };
              bodyOk = parsed.ok !== false;
              gatewayName = parsed.name || "";
            } catch {
              bodyOk = false;
            }
          }
          const ok = response.ok && validBody && bodyOk;
          return [name, {
            ok,
            url,
            detail: ok
              ? gatewayName ? `HTTP ${response.status} · ${gatewayName}` : `HTTP ${response.status}`
              : `HTTP ${response.status}${validBody ? "" : "; HTML response received"}`,
          }] as const;
        } catch (error) {
          return [name, {
            ok: false,
            url,
            detail: error instanceof Error ? error.message : "health check failed",
          }] as const;
        }
      }),
    ),
  );
  const ok = Object.values(checks).every((check) => check.ok);
  return {
    ok,
    url: "stdio://ai-chat-internal-mcp",
    detail: ok ? "internal MCP and runtime routes are healthy" : "one or more MCP/runtime routes are unhealthy",
    checks,
  };}
