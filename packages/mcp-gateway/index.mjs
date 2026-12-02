/**
 * Public module boundary for the AIO agent platform's MCP gateway.
 *
 * Keep the public API stable as the dispatch, transport and tool modules evolve.
 */
export {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Server,
  StdioServerTransport,
  childCacheKey,
  dispatchGatewayTool,
  modeToolCategory,
  runtimeModeRequiresApproval,
  shouldAutoApprove,
  removeMcpServer,
  getMcpEnvironment,
  listMcpCredentialTargets,
  updateMcpEnvironment,
  tools,
  visibleToolsForContext,
} from "./src/dispatch/gateway-core.mjs";
