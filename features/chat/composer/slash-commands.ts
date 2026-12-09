export type SlashCommandId = "model" | "goal" | "btw" | "compact";

export const BUILT_IN_SLASH_COMMANDS: ReadonlyArray<{
  id: SlashCommandId;
  label: string;
  description: string;
}> = [
  { id: "model", label: "/model", description: "Choose a model" },
  { id: "goal", label: "/goal", description: "Open the chat goal editor; /goal reset clears it" },
  { id: "btw", label: "/btw", description: "Ask or add context in this chat without stopping the current run" },
  { id: "compact", label: "/compact", description: "Compact the conversation context now (before the next turn while a run is active)" },
];

export const SLASH_SCOPES = ["model", "model-options", "mode", "access", "workspace", "chat"] as const;
export type SlashTrigger = { raw: string; query: string; scope?: typeof SLASH_SCOPES[number]; start?: number };

export function slashTriggerIdentity(trigger?: SlashTrigger | null): string | null {
  return trigger ? `${trigger.start ?? 0}:${trigger.raw}` : null;
}

/** The slash owns only a separate token before the caret, never a path, URL, selection, or suffix. */
export function slashTrigger(input: string, cursor: number, selectionEnd = cursor): SlashTrigger | null {
  if (!Number.isInteger(cursor) || cursor < 1 || cursor > input.length || cursor !== selectionEnd) return null;
  if (cursor < input.length && !/\s/u.test(input[cursor])) return null;
  const start = input.lastIndexOf("/", cursor - 1);
  if (start < 0 || (start > 0 && !/\s/u.test(input[start - 1]))) return null;
  const raw = input.slice(start, cursor);
  const location = start ? { start } : {};
  const plain = raw.match(/^\/([a-z-]*)$/i);
  if (plain) return { raw, query: plain[1].toLowerCase(), ...location };
  const scoped = raw.match(/^\/([a-z-]+)(?:[ \t]+|:[ \t]*)([^\/\r\n]{0,160})$/i);
  const scope = SLASH_SCOPES.find(name => name === scoped?.[1].toLowerCase());
  return scoped && scope ? { raw, scope, query: scoped[2], ...location } : null;
}

export function slashCommandQuery(input: string, cursorPosition: number): string | null {
  return slashTrigger(input, cursorPosition)?.query ?? null;
}

/** Refuse stale DOM edits; a command consumes only its own token. */
export function consumeSlashTrigger(input: string, trigger: SlashTrigger | null): string | null {
  if (!trigger) return input;
  const start = trigger.start ?? 0;
  const end = start + trigger.raw.length;
  if (!input.startsWith(trigger.raw, start) || (start > 0 && !/\s/u.test(input[start - 1]))
      || (end < input.length && !/\s/u.test(input[end]))) return null;
  const suffix = input.slice(end);
  if (!start) return suffix.trimStart();
  const prefix = input.slice(0, start);
  // Keep newlines/indentation in the draft. Only remove one redundant horizontal separator.
  return prefix + (/[ \t]$/.test(prefix) && /^[ \t]/.test(suffix) ? suffix.slice(1) : suffix);
}

export function goalCommandAction(argument: string): { kind: "reset" } | { kind: "set"; goal: string } {
  const goal = argument.trim().slice(0, 4_000);
  return !goal || /^(?:reset|clear)$/i.test(goal) ? { kind: "reset" } : { kind: "set", goal };
}

export function btwCommandArgument(argument: string) {
  const hint = argument.match(/^--context(?:\s+([\s\S]*))?$/i);
  return hint ? { kind: "context" as const, text: (hint[1] || "").trim() }
    : { kind: "question" as const, text: argument.trim() };
}

export type BtwSubmission = { anchor?: import("@/features/chat/transcript/question-transcript").QuestionAnswerAnchor; chatId: string; argument: string; requestId: string; pending: boolean; jobId?: string };

export function matchSlashCommand(input: string): { id: SlashCommandId; argument: string } | null {
  const match = input.trim().match(/^\/([a-z-]+)(?:\s+([\s\S]*))?$/i);
  if (!match) return null;
  const command = BUILT_IN_SLASH_COMMANDS.find((item) => item.id === match[1].toLowerCase());
  return command ? { id: command.id, argument: (match[2] || "").trim() } : null;
}
