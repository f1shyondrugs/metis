import { startGateway } from "./src/dispatch/gateway-core.mjs";

startGateway().catch(error => {
  console.error("Fatal", error);
  process.exitCode = 1;
});
