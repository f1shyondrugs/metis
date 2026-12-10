import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";

const root = path.resolve(import.meta.dirname, "..");
const code = /\.(?:[cm]?[jt]sx?)$/;
const posix = (file: string) => file.split(path.sep).join("/");
const files = (directory: string) => readdirSync(path.join(root, directory), { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && code.test(entry.name) && !/\.d\.[cm]?ts$/.test(entry.name))
  .map(entry => posix(path.relative(root, path.join(entry.parentPath, entry.name))));
const resolveFrom = (from: string, value: string) => {
  const relative = value.startsWith("@/") ? value.slice(2)
    : value.startsWith(".") ? posix(path.normalize(path.join(path.dirname(from), value))) : null;
  if (!relative) return;
  return ["", ".ts", ".tsx", ".mjs", ".cjs", ".js", "/index.ts", "/index.tsx", "/index.mjs"]
    .map(ext => relative + ext)
    .find(candidate => existsSync(path.join(root, candidate)) && code.test(candidate));
};

function visitSpecifiers(file: string, visit: (specifier: string, typeOnly: boolean) => void) {
  const tree = ts.createSourceFile(file, readFileSync(path.join(root, file), "utf8"), ts.ScriptTarget.Latest, true);
  function walk(node: ts.Node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const clause = ts.isImportDeclaration(node) ? node.importClause : undefined;
        const specifiers = clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements : undefined;
        const typeOnly = Boolean((ts.isExportDeclaration(node) && node.isTypeOnly) || clause?.isTypeOnly
          || (!clause?.name && specifiers?.length && specifiers.every(item => item.isTypeOnly)));
        visit(node.moduleSpecifier.text, typeOnly);
      }
    } else if (ts.isImportTypeNode(node)) {
      const arg = node.argument;
      if (ts.isLiteralTypeNode(arg) && ts.isStringLiteral(arg.literal)) visit(arg.literal.text, true);
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
      || (ts.isIdentifier(node.expression) && node.expression.text === "require"))) {
      const arg = node.arguments[0];
      if (arg && ts.isStringLiteralLike(arg)) visit(arg.text, false);
    }
    ts.forEachChild(node, walk);
  }
  walk(tree);
}

test("shared code has no runtime dependency on features or the server", () => {
  const violations: string[] = [];
  for (const file of files("shared")) visitSpecifiers(file, (specifier, typeOnly) => {
    const target = resolveFrom(file, specifier);
    if (!typeOnly && target && /^(features|server)\//.test(target)) violations.push(file + " -> " + target);
  });
  assert.deepEqual(violations, []);
});

// Ratchet: shared/** (non-test) must not import features/** or server/** in any form,
// including `import type` and `import("…")` types. These entries target modules owned by the
// shared/domain extraction (K5); each one is removed when that module moves into shared.
// The list may only shrink: stale entries fail the test below.
const sharedBackEdgeAllowlist = new Set<string>([
  "shared/contracts/chat-client.ts -> features/chat/run/run-control-event",
  "shared/contracts/chat-client.ts -> features/chat/session/chat-transcript",
  "shared/contracts/chat-client.ts -> features/chat/transcript/question-contract",
  "shared/contracts/chat-client.ts -> features/chat/transcript/question-transcript",
  "shared/contracts/edited-file-diff-request.ts -> features/chat/transcript/edited-files",
  "shared/contracts/store-types.ts -> features/chat/run/run-control-event",
  "shared/contracts/store-types.ts -> features/chat/transcript/edited-files",
  "shared/contracts/store-types.ts -> features/chat/transcript/question-contract",
  "shared/contracts/store-types.ts -> features/chat/transcript/question-transcript",
  "shared/contracts/store-types.ts -> features/chat/transcript/research-progress",
  "shared/contracts/tool-display/layout.ts -> features/chat/run/run-control-event",
]);

test("shared code has no type-level or runtime dependency on features or the server", () => {
  const found = new Set<string>();
  for (const file of files("shared")) {
    if (/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file) || file.includes("/__tests__/")) continue;
    visitSpecifiers(file, specifier => {
      const target = resolveFrom(file, specifier);
      if (target && /^(features|server)\//.test(target)) found.add(file + " -> " + target.replace(/\.[cm]?[jt]sx?$/, ""));
    });
  }
  assert.deepEqual([...found].filter(edge => !sharedBackEdgeAllowlist.has(edge)).sort(), []);
  assert.deepEqual([...sharedBackEdgeAllowlist].filter(edge => !found.has(edge)).sort(), [], "stale allowlist entries");
});

test("features do not import server implementation at runtime", () => {
  const violations: string[] = [];
  for (const file of files("features")) visitSpecifiers(file, (specifier, typeOnly) => {
    const target = resolveFrom(file, specifier);
    if (!typeOnly && target?.startsWith("server/")) violations.push(file + " -> " + target);
  });
  assert.deepEqual(violations, []);
});

test("standalone MCP imports are native ESM and resolve without TypeScript aliases", () => {
  const violations: string[] = [];
  for (const file of files("packages/mcp-gateway")) visitSpecifiers(file, (specifier, typeOnly) => {
    if (typeOnly) return;
    if (specifier.startsWith("@/") || (specifier.startsWith(".")
      && (!specifier.endsWith(".mjs") || !existsSync(path.resolve(root, path.dirname(file), specifier))))) {
      violations.push(file + " -> " + specifier);
    }
  });
  assert.deepEqual(violations, []);
});
