// Compatibility entry for existing installed service units. New installations
// use packages/mcp-gateway/cli.mjs; all implementation lives in that package.
import { startGateway } from "../../packages/mcp-gateway/src/dispatch/gateway-core.mjs";
import { isDirectExecution } from "../../packages/mcp-gateway/src/transport/entrypoint.mjs";

export * from "../../packages/mcp-gateway/src/dispatch/gateway-core.mjs";

if (isDirectExecution(import.meta.url)) {
  startGateway().catch(error => { console.error("Fatal", error); process.exit(1); });
}
