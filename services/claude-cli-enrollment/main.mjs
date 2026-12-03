import { chmod, realpath } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createEnrollmentBroker, configuredPortal } from "./broker.mjs";
import { makeDesktopRuntime, egressHosts } from "./runtime.mjs";

const env = process.env;
const runtime = env.RUNTIME_DIRECTORY;
const origin = configuredPortal(env.METIS_CLAUDE_CLI_SIGN_IN_URL);
const port = Number(env.METIS_CLAUDE_ENROLL_PORT);
const assetRoot = await realpath(env.METIS_CLAUDE_ENROLL_NOVNC_ROOT);
if (!runtime?.startsWith("/run/") || !Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error("Invalid enrollment listener configuration");
}
const broker = createEnrollmentBroker({
  origin, assetRoot, siteRoot: fileURLToPath(new URL("./site", import.meta.url)),
  startDesktop: await makeDesktopRuntime({
    root: runtime, cli: env.METIS_CLAUDE_CODE_CLI, data: env.CHAT_DATA_DIR,
    uid: Number(env.METIS_CLAUDE_ENROLL_UID), gid: Number(env.METIS_CLAUDE_ENROLL_GID),
    image: env.METIS_CLAUDE_ENROLL_IMAGE, allowed: egressHosts(env.METIS_CLAUDE_ENROLL_EGRESS_HOSTS),
  }),
});
const open = (server, ...args) => new Promise((ok, fail) => {
  server.once("error", fail);
  server.listen(...args, ok);
});
const socket = join(runtime, "control.sock");
try {
  await open(broker.controls, socket);
  await chmod(socket, 0o660);
  await open(broker.publicServer, port, "127.0.0.1");
} catch {
  await broker.close();
  throw new Error("Could not start enrollment listeners");
}
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => { void broker.close().finally(() => process.exit()); });
}
