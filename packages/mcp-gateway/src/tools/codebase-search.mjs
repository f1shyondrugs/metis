// Git and repository search tools.
// Handlers receive (args, ctx); ctx carries the dispatcher state resolved before the handler lookup.
import { normalizeWorkspaceSearch, buildWorkspaceSearchProgram } from "./files/workspace-search.mjs";
import path from "node:path";
import { findSymbol, inspectCodebase, searchRepository } from "../../../../server/workspaces/repo-index.mjs";
import { usesMappedLinuxFileAccess } from "../../../../shared/contracts/os-file-access.mjs";
import { ROOT } from "../dispatch/runtime-config.mjs";
import { isHostAdminContext, currentIdentity, currentWorkspace } from "../dispatch/execution-context.mjs";
import { asText } from "../dispatch/result-helpers.mjs";
import { runShell, runSpawn } from "./command/shell-runner.mjs";

async function handle_git_status(args, ctx) {
  const { name } = ctx;
  const command = name === "git_status" ? "git status --short --branch" : "git diff --no-ext-diff";
  return asText(await runShell({
    target: "server",
    cwd: currentWorkspace() || ROOT,
    timeout: 60,
    command,
  }));
}

async function handle_grep_search(args, ctx) {
  const { name, context } = ctx;
  const identity = currentIdentity();
  if (!identity && (process.getuid?.() === 0 || context.userId) && !(process.platform === "win32" && isHostAdminContext(context))) {
    throw new Error("Workspace search requires a valid OS user mapping.");
  }
  const workspace = currentWorkspace() || ROOT;
  const request = normalizeWorkspaceSearch(name, args);
  request.path = path.resolve(workspace, request.path);
  if (!usesMappedLinuxFileAccess(identity)) request.workspace = workspace;
  const result = await runSpawn(process.execPath, ["-"], 10, buildWorkspaceSearchProgram(request), workspace);
  if (result.exit_code !== 0) throw new Error(result.stderr || "Search exceeded its time budget. Narrow the path or pattern.");
  if (result.truncated) throw new Error("Search output exceeded its limit. Narrow the path or lower limit.");
  return asText(JSON.parse(result.stdout));
}

async function handle_repo_search(args, ctx) {
  const { name, context } = ctx;
  if (context.userId && !isHostAdminContext(context)) {
    throw new Error("Shared repository indexing requires a Host-Admin. Use workspace shell tools under your isolated OS identity.");
  }
  const root = path.resolve(String(args.root || currentWorkspace() || ROOT));
  if (name === "find_symbol") {
    return asText(await findSymbol(root, String(args.symbol || ""), { limit: args.limit }));
  }
  const query = String(args.query || "").trim();
  if (!query) throw new Error("query is required");
  const result = name === "repo_search"
    ? await searchRepository(root, query, { limit: args.limit })
    : await inspectCodebase(root, query, { limit: args.limit });
  return asText(result);
}

export const codebaseSearchHandlers = {
  git_status: handle_git_status,
  git_diff: handle_git_status,
  grep_search: handle_grep_search,
  file_search: handle_grep_search,
  repo_search: handle_repo_search,
  inspect_codebase: handle_repo_search,
  find_symbol: handle_repo_search,
};
