// Tool action verb, icon and category resolution.
export const SHELL_TOOL_NAMES = new Set([
  "execute_command",
  "remote_client_terminal",
  "shell",
  "bash",
  "run_terminal_cmd",
]);

export type ToolActionIcon =
  | "folder"
  | "search"
  | "read"
  | "edit"
  | "shell"
  | "mcp"
  | "browser"
  | "subagent"
  | "compress"
  | "todo"
  | "plan"
  | "canvas"
  | "memory"
  | "automation"
  | "other";

export type ToolActionCategory = "file" | "search" | "edit" | "shell" | "browser" | "memory" | "tool";

export function resolveToolAction(name?: string, kind?: string): {
  verb: string;
  icon: ToolActionIcon;
  category: ToolActionCategory;
} {
  const value = (name || "").toLowerCase();
  if (kind === "todo") return { verb: "Updated", icon: "todo", category: "tool" };
  if (kind === "plan") return { verb: "Updated", icon: "plan", category: "tool" };
  if (kind === "canvas") return { verb: "Updated", icon: "canvas", category: "tool" };
  if (kind === "automation") return { verb: "Updated", icon: "automation", category: "tool" };
  if (kind === "compaction" || /(compact|compaction)/.test(value)) {
    return { verb: "Compacted", icon: "compress", category: "tool" };
  }
  if (kind === "subagent" || /(subagent|delegate)/.test(value)) {
    return { verb: "Delegated", icon: "subagent", category: "tool" };
  }
  if (kind === "memory" || /(memory|remember)/.test(value)) {
    const verb = /(list)/.test(value) ? "Listed" : /(delete|remove)/.test(value) ? "Deleted" : /(edit|update)/.test(value) ? "Updated" : "Saved";
    return { verb, icon: "memory", category: "memory" };
  }
  if (kind === "browser" || /(browser_|navigate|playwright|webfetch|web_fetch)/.test(value)) {
    return { verb: "Browsed", icon: "browser", category: "browser" };
  }
  if (kind === "shell" || SHELL_TOOL_NAMES.has(value) || /(execute_command|terminal)/.test(value)) {
    return { verb: "Ran", icon: "shell", category: "shell" };
  }
  if (kind === "edit" || /(write_file|edit_file|delete_file|apply_patch|strreplace)/.test(value)) {
    return { verb: /delete|remove|unlink/.test(value) ? "Deleted" : "Edited", icon: "edit", category: "edit" };
  }
  if (/(grep|ripgrep)/.test(value)) {
    return { verb: "Grepped", icon: "search", category: "search" };
  }
  if (/(search_tools|get_mcp_tools|list_mcp|search_registry)/.test(value)) {
    return { verb: "Searched", icon: "mcp", category: "search" };
  }
  if (/(web_search|context_search|exa_|github_search|repo_search|file_search|inspect_codebase|find_symbol)/.test(value) || (kind === "mcp" && value.includes("search"))) {
    return { verb: "Searched", icon: "search", category: "search" };
  }
  if (/(list_directory|glob|listdir)/.test(value)) {
    return { verb: "Explored", icon: "folder", category: "file" };
  }
  if (kind === "read" || /(read_file|read_lints|^read$)/.test(value)) {
    return { verb: "Read", icon: "read", category: "file" };
  }
  if (kind === "mcp" || value.includes("mcp") || value === "call_mcp_tool") {
    return { verb: "Used", icon: "mcp", category: "tool" };
  }
  return { verb: "Used", icon: "other", category: "tool" };
}
