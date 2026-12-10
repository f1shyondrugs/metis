// Merges domain handler maps into one lookup table; a tool name may be registered only once.
export function mergeHandlers(...maps) {
  const merged = {};
  for (const map of maps) {
    for (const [toolName, handler] of Object.entries(map)) {
      if (Object.hasOwn(merged, toolName)) throw new Error(`Duplicate gateway tool handler: ${toolName}`);
      merged[toolName] = handler;
    }
  }
  return merged;
}
