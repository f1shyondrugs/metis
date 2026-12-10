// Registry of every domain handler map; dispatchGatewayTool looks tool names up here.
import { mergeHandlers } from "./handler-support.mjs";
import { workspacesHandlers } from "./workspaces.mjs";
import { automationsHandlers } from "./automations.mjs";
import { projectChatsHandlers } from "./project-chats.mjs";
import { notesMemoryHandlers } from "./notes-memory.mjs";
import { diagnosticsHandlers } from "./diagnostics.mjs";
import { mcpRegistryHandlers } from "./mcp-registry.mjs";
import { userInteractionHandlers } from "./user-interaction.mjs";
import { subagentsHandlers } from "./subagents.mjs";
import { codebaseSearchHandlers } from "./codebase-search.mjs";
import { webToolsHandlers } from "./web-tools.mjs";
import { attachmentsHandlers } from "./attachments.mjs";
import { browserControlHandlers } from "./browser-control.mjs";
import { hostSystemHandlers } from "./host-system.mjs";
import { fileToolsHandlers } from "./file-tools.mjs";
import { windowsToolsHandlers } from "./windows-tools.mjs";
import { workflowsHandlers } from "./workflows.mjs";

export const TOOL_HANDLERS = Object.freeze(mergeHandlers(
  workspacesHandlers,
  automationsHandlers,
  projectChatsHandlers,
  notesMemoryHandlers,
  diagnosticsHandlers,
  mcpRegistryHandlers,
  userInteractionHandlers,
  subagentsHandlers,
  codebaseSearchHandlers,
  webToolsHandlers,
  attachmentsHandlers,
  browserControlHandlers,
  hostSystemHandlers,
  fileToolsHandlers,
  windowsToolsHandlers,
  workflowsHandlers,
));
