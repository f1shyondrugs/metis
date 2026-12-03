import assert from "node:assert/strict";
import test from "node:test";
import { findQuoteMatches } from "../features/chat/transcript/chat-quote-navigation";

test("locates a quote across inline markdown and block boundaries using real offsets", () => {
  const spans = [{ text: "Before: " }, { text: "quoted word" }, { text: "\tword" }, { text: "Last paragraph.", breakBefore: true }];
  assert.deepEqual(findQuoteMatches(spans, " quoted word\nword Last "), [{
    start: { span: 1, offset: 0 }, end: { span: 3, offset: 4 },
  }]);
});

test("does not jump across text that is absent or guess between repeated source ranges", () => {
  assert.deepEqual(findQuoteMatches([{ text: "A distinct source" }], "not here"), []);
  assert.deepEqual(findQuoteMatches([{ text: "   " }], " "), []);
  assert.equal(findQuoteMatches([{ text: "same exact words + same exact words" }], "same exact words").length, 2);
});

test("keeps UTF-16 range offsets for emoji and non-Latin text", () => {
  assert.deepEqual(findQuoteMatches([{ text: "😀 " }, { text: "日本語 and text" }], "😀 日本語"), [{
    start: { span: 0, offset: 0 }, end: { span: 1, offset: 3 },
  }]);
});
