import { conversationCatalog } from "../tools/conversation/conversation-catalog.mjs";
import { browserAccessCatalog } from "../tools/browser/browser-access-catalog.mjs";
import { integrationCatalog } from "../registry/integration-catalog.mjs";
import { browserWebCatalog } from "../tools/browser/browser-web-catalog.mjs";
import { hostToolCatalog } from "../tools/devices/host-tool-catalog.mjs";
import { operationsCatalog } from "../registry/operations-catalog.mjs";

/** Each group retains its public discovery position. */
export function createToolCatalog(HOSTS) {
  const targetProp = {
    type: "string",
    default: "server",
    description: `Metis configured hosts: ${Object.keys(HOSTS).join(", ")}. For the user's Remote Device use client:<id> with the exact id from list_remote_clients. A device name is not an id. Omitted target means the Metis server, never the user's PC.`,
  };
  return [
    ...conversationCatalog(),
    ...browserAccessCatalog(),
    ...integrationCatalog(),
    ...browserWebCatalog(),
    ...hostToolCatalog(targetProp),
    ...operationsCatalog(),
  ];
}
