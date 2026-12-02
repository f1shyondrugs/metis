import path from "node:path";
import { escape } from "minimatch";
import { isInsideWorkspace } from "@/server/auth/user-isolation";
import { fileNameSearchPattern } from "@/server/workspaces/file-editor-search";
import { workspaceSearchResult, type WorkspaceSearchResult } from "@/features/workspace/files/workspace-search-result";
import { referenceMatches, type ReferenceResult } from "@/shared/references/reference-search";

const LIMIT = 30;
type FileSearch = (args: { path: string; pattern: string; limit: number; max_depth: number; include_directories: true }) => Promise<unknown>;
type WorkspaceHints = { directory?: string | null; openFile?: string | null };
const cleanAbsolutePath = (value: string | null | undefined) => typeof value === "string" && value.startsWith("/")
  && !value.startsWith("//") && value.length <= 4_096 && !/[\\\u0000-\u001f\u007f]/.test(value)
  && !value.split("/").includes("..") ? path.resolve(value) : null;

/** Only bounded file metadata from the existing OS-identity search; no paths are persisted here. */
export async function searchWorkspaceReferenceFiles(
  root: string, query: string, hints: WorkspaceHints, search: FileSearch, signal?: AbortSignal,
): Promise<ReferenceResult[]> {
  if (signal?.aborted) return [];
  const allowed = (raw: string | null | undefined) => {
    const value = cleanAbsolutePath(raw);
    return value && isInsideWorkspace(root, value) ? value : null;
  };
  const absolute = query.startsWith("/");
  const prefix = absolute ? allowed(query) : null;
  if (absolute && !prefix) return [];
  const folder = allowed(hints.directory), opened = allowed(hints.openFile);
  const accepts = (candidate: string) => prefix
    ? query.endsWith("/") ? isInsideWorkspace(prefix, candidate)
      : candidate.startsWith(prefix)
    : referenceMatches(query, path.basename(candidate), candidate);
  const run = async (scope: string, pattern: string, limit: number, depth: number) => {
    try {
      const result = workspaceSearchResult(await search({
        path: scope, pattern, limit, max_depth: depth, include_directories: true,
      }));
      return result?.type === "file_search" && allowed(result.root) ? result : undefined;
    } catch {
      // Stale workspace tabs or missing local path rights must not hide chat attachments.
      return undefined;
    }
  };
  const hint = async (candidate: string | null, expected: NonNullable<WorkspaceSearchResult["rootKind"]>) => {
    if (!candidate || !accepts(candidate)) return null;
    const result = await run(candidate, "*", 1, 0);
    return result?.rootKind === expected ? result.root : null;
  };
  // Absolute prefixes request the existing parent, not a global recursive traversal.
  const scope = prefix ? query.endsWith("/") || prefix === root ? prefix : path.dirname(prefix)
    : query ? folder : null;
  const pattern = prefix
    ? query.endsWith("/") || prefix === root ? "*" : escape(path.basename(prefix)) + "*"
    : query ? fileNameSearchPattern(query) : "*";
  const [file, directory, matches] = await Promise.all([
    hint(opened, "file"), hint(folder, "directory"),
    scope && allowed(scope) ? run(scope, pattern, LIMIT, absolute ? 0 : 5) : undefined,
  ]);
  if (signal?.aborted) return [];
  const out: ReferenceResult[] = [], seen = new Set<string>();
  const add = (candidate: string, directory: boolean, detail?: string) => {
    const checked = allowed(candidate);
    if (!checked || !accepts(checked) || seen.has(checked)) return;
    const qualified = directory && checked !== "/" ? checked + "/" : checked;
    if (qualified.length > 1_990) return; // Reference-link IDs have their own size bound.
    seen.add(checked);
    out.push({
      kind: "file", id: "workspace:" + qualified, label: path.basename(checked) || "/",
      path: qualified, target: "server", detail: detail ? qualified + " · " + detail : qualified,
    });
  };
  if (file) add(file, false, "Open file");
  if (directory) add(directory, true, "Open folder");
  for (const entry of matches?.entries ?? []) add(entry.absolutePath, entry.directory === true);
  return out.slice(0, LIMIT);
}

/** Prefer the actual open entries without replacing other authorized search sources. */
export function mergeWorkspaceReferenceFiles(workspace: ReferenceResult[], history: ReferenceResult[]) {
  const local = new Set(workspace.map(item => item.path));
  return [...workspace, ...history.filter(item => item.target !== "server" || !local.has(item.path))].slice(0, 80);
}
