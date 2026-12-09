import assert from "node:assert/strict";
import test from "node:test";
import { completedUpdate, readReleaseChanges } from "../server/updates/update-completion";
import { createReleaseManifest } from "../server/updates/release-manifest";
import type { UpdateJob } from "../server/updates/update-job";

const now = Date.parse("2026-03-01T10:00:00Z");
const before = "a".repeat(40);
const after = "b".repeat(40);
const job: UpdateJob = {
  jobId: "fixture", status: "ready", startedAt: new Date(now - 60000).toISOString(),
  finishedAt: new Date(now - 1000).toISOString(), fromLabel: "v1.0.32", toLabel: "v1.0.33",
  fromTag: "v1.0.32", toTag: "v1.0.33", fromCommit: before, logs: [],
};
const manifest = createReleaseManifest({packageVersion:"1.0.33",releaseTag:"v1.0.33",commit:after});

test("completion requires a fresh ready job and the intended active build", () => {
  assert.deepEqual(completedUpdate(job,manifest,now),{jobId:"fixture",from:"v1.0.32",to:"v1.0.33"});
  assert.equal(completedUpdate({...job,status:"failed"},manifest,now),null);
  assert.equal(completedUpdate({...job,status:"preparing"},manifest,now),null);
  assert.equal(completedUpdate(job,{...manifest,tag:"v1.0.32",commit:before},now),null);
  assert.equal(completedUpdate({...job,toCommit:before},manifest,now),null);
  assert.equal(completedUpdate({...job,finishedAt:"invalid"},manifest,now),null);
  assert.equal(completedUpdate(job,manifest,now+600000),null);
});

test("commit updates must match the served commit, not their requested label", () => {
  const request = {...job,toTag:null,toCommit:after.slice(0,12)};
  const active = {...manifest,tag:null};
  assert.equal(completedUpdate(request,active,now)?.to,after.slice(0,12));
  assert.equal(completedUpdate(request,{...active,commit:before},now),null);
  assert.equal(completedUpdate({...request,toCommit:null},active,now),null);
});

test("changelog only includes the installed version section", () => {
  const history = "# Changelog\n\n## v1.0.33 — Today\n\n- One change\n\n## v1.0.32\n- Old change";
  assert.equal(readReleaseChanges(history,"v1.0.33"),"- One change");
  assert.equal(readReleaseChanges(history,"v1.0.3"),"");
});
