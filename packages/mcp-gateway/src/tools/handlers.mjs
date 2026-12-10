// Registry of every domain handler map; dispatchGatewayTool looks tool names up here.
import { mergeHandlers } from "./handler-support.mjs";
import { workspacesHandlers } from "./workspaces.mjs";
import { automationsHandlers } from "./automations.mjs";
import { projectChatsHandlers } from "./project-chats.mjs";
import { notesMemoryHandlers } from "./notes-memory.mjs";
import { diagnosticsHandlers } from "./diagnostics.mjs";

export const TOOL_HANDLERS = Object.freeze(mergeHandlers(
  workspacesHandlers,
  automationsHandlers,
  projectChatsHandlers,
  notesMemoryHandlers,
  diagnosticsHandlers,
));
