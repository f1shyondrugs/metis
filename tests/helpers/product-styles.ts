import { readFileSync } from "node:fs";

/** Read app-owned CSS in the same order as Tailwind's local imports. */
export function readProductStyles(): string {
  const entry = new URL("../../app/globals.css", import.meta.url);
  return readFileSync(entry, "utf8").replace(
    /^@import "(\.\.\/[^"]+\.css)";$/gm,
    (_, relative: string) => readFileSync(new URL(relative, entry), "utf8"),
  );
}
