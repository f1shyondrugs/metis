import { acpCliAdapter } from "../adapters/acp-cli";

export const OPENCODE_MCP_ONLY_CONFIG = {
  tools: {
    read: false,
    write: false,
    edit: false,
    patch: false,
    apply_patch: false,
    glob: false,
    grep: false,
    list: false,
    bash: false,
    task: false,
    todowrite: false,
    todoread: false,
    webfetch: false,
    websearch: false,
    lsp: false,
    skill: false,
    question: false,
  },
} as const;

export const OPENCODE_MCP_ONLY_ENV = {
  OPENCODE_CONFIG_CONTENT: JSON.stringify(OPENCODE_MCP_ONLY_CONFIG),
  OPENCODE_DISABLE_PROJECT_CONFIG: "true",
  OPENCODE_DISABLE_EXTERNAL_SKILLS: "true",
  OPENCODE_DISABLE_DEFAULT_PLUGINS: "true",
} as const;

export const opencodeAdapter = acpCliAdapter({
  key: "opencode-cli",
  runtimeId: "opencode",
  binary: "opencode",
  args: ["acp", "--pure"],
  env: OPENCODE_MCP_ONLY_ENV,
});
