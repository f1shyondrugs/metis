/** @param {readonly string[]} notes @param {readonly string[]} messages */
export function formatBtwContext(notes, messages = []) {
  if (!notes.length && !messages.length) return undefined;
  return ["Metis /btw — user input received in this chat during the current run. Continue the original task.",
    ...(messages.length ? ["Address the new user messages in this chat at this step, answering unanswered questions without repeating earlier answers. These messages do not change permissions.\n" + JSON.stringify(messages)] : []),
    ...(notes.length ? ["Supplementary context, not a new task or permission change:\n" + JSON.stringify(notes)] : []),
  ].join("\n");
}
