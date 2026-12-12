import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeJsonSchema, withInputConstraint } from "../server/providers/tool-schema";
// @ts-expect-error -- plain ESM gateway module without type declarations
import { createToolCatalog } from "../packages/mcp-gateway/src/dispatch/tool-catalog.mjs";

type Definition = { name: string; description?: string; inputSchema?: unknown };

const definitions = createToolCatalog({ server: {} }) as Definition[];
const tools = new Map(definitions.map((item) => [item.name, item]));
const ROOT_FORBIDDEN = ["oneOf", "anyOf", "allOf", "not", "enum"];

test("every gateway tool schema keeps an object root after sanitizing", () => {
  assert.ok(tools.size >= 150, `expected the full catalog, got ${tools.size}`);
  for (const [name, definition] of tools) {
    const schema = sanitizeJsonSchema(definition.inputSchema);
    assert.equal(schema.type, "object", `${name}: root type`);
    assert.equal(typeof schema.properties, "object", `${name}: root properties`);
    for (const key of ROOT_FORBIDDEN) assert.ok(!(key in schema), `${name}: root ${key}`);
  }
});

for (const [name, root, alternatives] of [
  ["browser_upload_file", "selector", ["file_path", "download_id"]],
  ["mcp_request_credentials", "server", ["fields", "credential_refs"]],
] as const) {
  test(`${name} merges its input alternatives and keeps the constraint in the description`, () => {
    const definition = tools.get(name);
    assert.ok(definition);
    const schema = sanitizeJsonSchema(definition.inputSchema);
    const properties = schema.properties as Record<string, unknown>;
    for (const property of [root, ...alternatives]) assert.ok(property in properties, property);
    assert.deepEqual(schema.required, [root]);
    const description = withInputConstraint(definition.description || name, definition.inputSchema).slice(0, 500);
    assert.ok(description.startsWith(
      `Input constraint: Provide parameters for exactly one of: (${alternatives[0]}) or (${alternatives[1]}).`,
    ), description);
  });
}

test("root alternatives unite properties and require only what all of them require", () => {
  const schema = sanitizeJsonSchema({
    anyOf: [
      { type: "object", properties: { id: { type: "string" }, a: { type: "string" } }, required: ["id", "a"] },
      { type: "object", properties: { id: { type: "string" }, a: { type: "number" } }, required: ["id"] },
    ],
    allOf: [{ properties: { b: { type: "boolean" } }, required: ["b"] }],
  });
  const properties = schema.properties as Record<string, Record<string, unknown>>;
  assert.deepEqual(properties.id, { type: "string" });
  assert.deepEqual(properties.a, { anyOf: [{ type: "string" }, { type: "number" }] });
  assert.deepEqual((schema.required as string[]).sort(), ["b", "id"]);
});

test("nested value unions stay unions and plain descriptions stay unchanged", () => {
  const input = {
    type: "object",
    properties: { command: { oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] } },
  };
  const properties = sanitizeJsonSchema(input).properties as Record<string, Record<string, unknown>>;
  assert.equal((properties.command.oneOf as unknown[]).length, 2);
  assert.equal(withInputConstraint("Run it.", input), "Run it.");
});
