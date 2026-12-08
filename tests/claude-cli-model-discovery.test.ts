import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test from "node:test";
import { claudeModelEffort, claudeModelSupportsFast, readClaudeModelMetadata, discoverClaudeCliModels } from "../server/providers/claude-code/model-discovery";

const row = { value: "official-alias", displayName: "Official alias", description: "Runtime metadata" };
const frame = { type: "control_response", response: { request_id: "metadata", subtype: "success",
  response: { account: { private: "private-marker" }, models: [row] } } };

function fixture(output: string, prepared = false) {
  const script = `let input=""; process.stdin.on("data", c => input+=c).on("end", () => {
    const expected = ${JSON.stringify(prepared ? "" : '{"type":"control_request","request_id":"metadata","request":{"subtype":"initialize"}}\n')};
    if(input !== expected) process.exit(1);
    process.stderr.write("private-marker");
    process.stdout.write(${JSON.stringify(output)});
  });`;
  return readClaudeModelMetadata(spawn(process.execPath, ["-e", script]), prepared);
}

test("only sends initialize + EOF, never returns private response fields", async () => {
  const expected = [{id:row.value, displayName:row.displayName, description:row.description}];
  assert.deepEqual(await fixture('{"type":"system"}\n'+JSON.stringify(frame)), expected);
  assert.deepEqual(await fixture(JSON.stringify([row]), true), expected);
});

test("wrong correlation, duplicate replies, failures and unusable catalogs fail closed", async () => {
  for (const data of [JSON.stringify(frame).replace('"metadata"', '"foreign"'), "private-marker",
    JSON.stringify(frame)+"\n"+JSON.stringify(frame), JSON.stringify(frame).replace('"success"', '"error"')]) {
    await assert.rejects(fixture(data), {message:"Claude CLI model metadata is unavailable for this connection."});
  }
  for (const rows of [null,[row,row],[{displayName:"missing id"}],[{...row,resolvedModel:7}],
    [{...row,value:"alias[2m]"}],[{...row,description:null}]]) await assert.rejects(fixture(JSON.stringify(rows),true));
});

test("display resolved identities without collapsing aliases or changing selection IDs", async () => {
  const resolvedModel = "cli-resolved";
  const rows = [
    { ...row, value: "primary", resolvedModel },
    { ...row, value: "primary[1m]", displayName: "Long context", resolvedModel },
    { ...row, value: "alias", displayName: resolvedModel, resolvedModel }
  ];
  for (const prepared of [true,false]) {
    const data = prepared ? rows : {...frame,response:{...frame.response,response:{models:rows}}};
    assert.deepEqual(await fixture(JSON.stringify(data),prepared),rows.map((r,i) => ({
      id:r.value, description:row.description, displayName:i===2 ? resolvedModel : r.displayName+" · "+resolvedModel
    })));
  }
});

test("effort depends on the selected CLI row, never on a model name or an assumed default", async () => {
  const [capable, absent, disabled] = await fixture(JSON.stringify([
    { ...row, value: "primary", supportsEffort: true, supportedEffortLevels: ["high", "max", "high", "future-value"] },
    { ...row, value: "another-profile", supportsEffort: true },
    { ...row, value: "disabled", supportsEffort: false, supportedEffortLevels: ["high"] },
  ]), true);
  assert.deepEqual(capable.parameters, [{ id: "effort", displayName: "Thinking", values: [{ value: "high" }, { value: "max" }] }]);
  assert.equal(claudeModelEffort(capable, "max"), "max");
  assert.equal(claudeModelEffort(capable, "low"), undefined);
  assert.equal(claudeModelEffort(capable, "future-value"), undefined);
  assert.equal(claudeModelEffort(capable, undefined), undefined);
  assert.equal(claudeModelEffort(absent, "high"), undefined);
  assert.equal(claudeModelEffort(disabled, "high"), undefined);
  assert.equal(claudeModelEffort({ ...capable, parameterSource: "registry" }, "high"), undefined);
  assert.equal(capable.defaultParams, undefined);
});

test("Speed is offered only for positively confirmed prepared CLI models; default is Standard", async () => {
  const available = { ...row, value: "allowed", metisFastModeEligible: true };
  const supportedOnly = { ...row, value: "not-entitled", supportsFastMode: true };
  const [yes, no] = await fixture(JSON.stringify([available, supportedOnly]), true);
  assert.equal(claudeModelSupportsFast(yes), true);
  assert.equal(claudeModelSupportsFast(no), false);
  assert.deepEqual(yes.defaultParams, [{ id: "speed", value: "standard" }]);
  assert.match(yes.parameters?.[0]?.values[1]?.displayName || "", /usage credits/);
  const legacy = { ...frame, response: { ...frame.response, response: { models: [available] } } };
  assert.equal(claudeModelSupportsFast((await fixture(JSON.stringify(legacy)))[0]), false);
});

test("successful empty and 500-row lists are valid; 501 rows are rejected", async () => {
  const rows = Array.from({length:501},(_,i)=>({value:"alias-"+i,displayName:"Name"}));
  for (const prepared of [true,false]) {
    const read = (models:typeof rows) => fixture(JSON.stringify(prepared ? models :
      {...frame,response:{...frame.response,response:{models}}}),prepared);
    assert.deepEqual(await read([]),[]);
    assert.equal((await read(rows.slice(1))).length,500);
    await assert.rejects(read(rows));
  }
});

test("an invalid connection cannot invoke the prepared helper", async () => {
  await assert.rejects(discoverClaudeCliModels("alice","../foreign"));
});
