import { modeById } from "@/shared/contracts/modes";
import { FILE_EDIT_DESCRIPTION, FILE_EDIT_PROPERTIES } from "../../../remote-client/file-edit.mjs";
import {
  jsonSchema,
  tool,
  type ToolSet,
} from "ai";
import { createXai } from "@ai-sdk/xai";
import { getGlobalModelSettings, type Chat } from "@/server/db/db-store";
import { DEVICE_TOOL_DESCRIPTIONS } from "@/packages/mcp-gateway/src/tools/devices/device-routing.mjs";
import { type ProviderContext } from "@/server/providers/adapters/context";

const remoteToolSchema = jsonSchema<Record<string, unknown>>({
  type: "object",
  properties: {
    target: {
      type: "string",
      description: "server or client:<remote-client-id>",
    },
    path: { type: "string" },
    content: { type: "string" },
    oldText: { type: "string" },
    newText: { type: "string" },
    command: { type: "string" },
    cwd: { type: "string" },
    timeout: { type: "integer" },
    client_id: { type: "string" },
  },
  additionalProperties: true,
});

export function providerRemoteTools(context: ProviderContext): ToolSet {
  const mode = modeById(
    context.job.modeId || context.chat.sessionState?.modeId,
    getGlobalModelSettings(context.job.userId).customModes || [],
  );
  const canWrite = mode.allowedCategories.includes("write");
  const canRemote = mode.allowedCategories.includes("remote");
  if (!canRemote) return {};
  const call = async (action: string, args: Record<string, unknown> = {}) => {
    const clientId =
      typeof args.target === "string" && args.target.startsWith("client:")
        ? args.target.slice("client:".length).trim()
        : typeof args.client_id === "string"
          ? args.client_id
          : "";
    if (action === "list_remote_clients") {
      const response = await fetch(
        process.env.AI_CHAT_INTERNAL_REMOTE_CLIENT_URL ||
          `http://127.0.0.1:${process.env.PORT || "3100"}/api/internal/remote-client`,
        {
          headers: {
            Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "")}`,
            "X-AI-Chat-User-Id": String(context.job.userId || ""),
          },
        },
      );
      const body = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(body.error || "Failed to list remote clients");
      return body.clients || [];
    }
    if (!clientId) throw new Error("target must be client:<remote-client-id>");
    const response = await fetch(
      process.env.AI_CHAT_INTERNAL_REMOTE_CLIENT_URL ||
        `http://127.0.0.1:${process.env.PORT || "3100"}/api/internal/remote-client`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "")}`,
          "X-AI-Chat-User-Id": String(context.job.userId || ""),
        },
        body: JSON.stringify({
          clientId,
          action,
          params: args,
          source: "agent",
        }),
      },
    );
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `Remote ${action} failed`);
    return body.result;
  };
  const remoteTool = (
    description: string,
    execute: (args: Record<string, unknown>) => Promise<unknown>,
  ) =>
    tool({
      description,
      inputSchema: remoteToolSchema,
      execute,
    } as never) as ToolSet[string];
  const tools: ToolSet = {
    list_remote_clients: remoteTool(
      DEVICE_TOOL_DESCRIPTIONS.list_remote_clients,
      () => call("list_remote_clients"),
    ),
    read_file: remoteTool("Read a UTF-8 file from a remote client.", (args) =>
      call("read_file", args),
    ),
    list_directory: remoteTool("List a directory on a remote client.", (args) =>
      call("list_directory", args),
    ),
    execute_command: remoteTool(DEVICE_TOOL_DESCRIPTIONS.execute_command, (args) =>
      call("execute_command", args),
    ),
  };
  if (canWrite) {
    tools.write_file = remoteTool(
      "Create or overwrite a UTF-8 file on a remote client.",
      (args) => call("write_file", args),
    );
    tools.edit_file = tool({
      description: FILE_EDIT_DESCRIPTION + " Requires target client:<remote-client-id>.",
      inputSchema: jsonSchema<Record<string, unknown>>({
        type: "object", properties: { target: { type: "string" }, ...FILE_EDIT_PROPERTIES },
        required: ["path", "target"], additionalProperties: false,
      }),
      execute: (args) => call("edit_file", args),
    });
    tools.delete_file = remoteTool(
      "Delete a file on a remote client.",
      (args) => call("delete_file", args),
    );
  }
  return tools;
}

export function providerLanguageTools(context: ProviderContext): ToolSet {
  const tools: ToolSet = { ...providerRemoteTools(context) };
  Object.assign(tools, providerNativeSearchTools(context));
  return tools;
}

export function providerNativeSearchTools(context: ProviderContext): ToolSet {
  if (context.connection.providerKey !== "xai") return {};
  const client = createXai({
    apiKey: context.connection.secret,
    ...(context.connection.baseUrl
      ? { baseURL: context.connection.baseUrl }
      : {}),
  });
  return {
    web_search: client.tools.webSearch() as never,
    x_search: client.tools.xSearch() as never,
  };
}
