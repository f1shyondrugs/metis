import { execFile } from "node:child_process";
import os from "node:os";
import { promisify } from "node:util";
import { getAuthenticatedUserId, isAuthenticated } from "@/server/auth/auth";
import { requestOriginAllowed } from "@/server/auth/request-network";
import { isHostAdmin } from "@/server/auth/user-access";
import { listCliVersions } from "@/server/providers/cli-versions";
import { isManagedRuntimeAvailable, managedRuntimePackages, runtimeVersionPattern } from "@/server/providers/managed-cli";
import { installProviderRuntime, managedRuntimeStatus, setRuntimeAutoUpdate } from "@/server/providers/runtime-updates";
import { providerProcessEnv } from "@/server/providers/process-env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const exec = promisify(execFile);
const cache = { "Cache-Control": "private, no-store" };

export async function GET(req: Request) {
  if (!(await isAuthenticated(req))) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const latestVersions = Object.fromEntries(Object.keys(managedRuntimePackages).filter(isManagedRuntimeAvailable)
    .map(id => [id, managedRuntimeStatus(id).latest]));
  return Response.json({ versions: await listCliVersions(), latestVersions }, { headers: cache });
}

async function mutationDenial(req: Request) {
  if (!requestOriginAllowed(req)) return Response.json({ error: "Invalid request origin." }, { status: 403 });
  if (!(await isAuthenticated(req))) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!isHostAdmin(await getAuthenticatedUserId(req))) {
    return Response.json({ error: "Only host administrators can manage runtime versions." }, { status: 403 });
  }
}

export async function PATCH(req: Request) {
  const denial = await mutationDenial(req);
  if (denial) return denial;
  const { provider, autoUpdate } = await req.json().catch(() => ({})) as { provider?: unknown; autoUpdate?: unknown };
  if (!isManagedRuntimeAvailable(provider) || typeof autoUpdate !== "boolean") {
    return Response.json({ error: "Choose a managed runtime and an update preference." }, { status: 400 });
  }
  await setRuntimeAutoUpdate(provider, autoUpdate);
  return Response.json({ ok: true }, { headers: cache });
}

let vendorUpdateRunning = false;
export async function POST(req: Request) {
  const denial = await mutationDenial(req);
  if (denial) return denial;
  const { provider, version } = await req.json().catch(() => ({})) as { provider?: unknown; version?: unknown };
  if (version !== undefined && (typeof version !== "string" || !runtimeVersionPattern.test(version))) {
    return Response.json({ error: "Choose a valid runtime version." }, { status: 400 });
  }
  if (isManagedRuntimeAvailable(provider)) {
    if (managedRuntimeStatus(provider).phase) return Response.json({ error: "This runtime is already being prepared." }, { status: 409 });
    try {
      await installProviderRuntime(provider, typeof version === "string" ? version : undefined);
      return Response.json({ ok: true }, { headers: cache });
    } catch (error) {
      if (error instanceof Error && error.message === "This runtime is already being prepared.") {
        return Response.json({ error: error.message }, { status: 409 });
      }
      return Response.json({ error: "Installation failed or the release is not compatible. The previous working runtime was kept." }, { status: 500 });
    }
  }
  if ((provider !== "cursor" && provider !== "antigravity") || version !== undefined) {
    return Response.json({ error: "Choose an installable runtime." }, { status: 400 });
  }
  if (vendorUpdateRunning) return Response.json({ error: "A vendor update is already running." }, { status: 409 });
  vendorUpdateRunning = true;
  try {
    await exec(provider === "cursor" ? "cursor-agent" : "agy", ["update"], {
      timeout: 240_000, maxBuffer: 64_000, env: { ...providerProcessEnv(), HOME: os.homedir() },
    });
    return Response.json({ ok: true }, { headers: cache });
  } catch {
    return Response.json({ error: "The vendor updater failed. This external CLI must already be installed." }, { status: 500 });
  } finally { vendorUpdateRunning = false; }
}
