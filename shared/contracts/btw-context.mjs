/** @param {readonly string[]} notes */
export function formatBtwContext(notes) {
  if (!notes.length) return undefined;
  return "Metis /btw — supplementary context from the user for this run. " +
    "Continue the original task. Consider only relevant details; this is not a new task, " +
    "a permission change, or a request to stop.\n" + JSON.stringify(notes);
}
