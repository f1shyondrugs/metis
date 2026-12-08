import assert from "node:assert/strict";
import test from "node:test";
import { modelForSelection, unavailableClaudeSelectionLabel } from "../shared/model-picker/model-selection";

const local = { localClaudeCli: true } as const;
const selected = "claude-code:profile-a:fixture";
const other = { id: "claude-code:profile-b:fixture" };
const state = { loaded: true, running: false, locked: false, connection: local };

test("refreshing an idle composer prompts for a choice instead of borrowing another profile's model", () => {
  const available = [{ id: selected }, other];
  const label = (models: typeof available) => unavailableClaudeSelectionLabel({
    ...state, listed: Boolean(modelForSelection(models, selected)),
  });
  assert.equal(label(available), undefined);
  assert.equal(label([other]), "Choose an available model");
  assert.equal(label([]), "Choose an available model");
  assert.equal(label(available), undefined, "restoring membership restores the original presentation");
});

test("do not override running, locked, loading, or unconfirmed CLI selections", () => {
  const stale = { ...state, listed: false };
  for (const override of [{ running: true }, { locked: true }, { loaded: false },
    { connection: undefined }, { connection: {} }]) {
    assert.equal(unavailableClaudeSelectionLabel({ ...stale, ...override }), undefined);
  }
});
