import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import { QuestionForm } from "../features/chat/transcript/question-form";
import type { PendingChatQuestion } from "../features/chat/transcript/question-contract";

Object.assign(globalThis, { React });

test("file selection is present only on an eligible question with a chat context", () => {
  const form: PendingChatQuestion = { questionId: "q", ordinaryUploads: true, questions: [{ id: "a", question: "Details?" }] };
  function render(value: PendingChatQuestion, chatId?: string) {
    return renderToStaticMarkup(<QuestionForm form={value} chatId={chatId} answers={[]} custom={[]} customActive={[]}
      onAnswersChange={() => {}} onCustomChange={() => {}} onCustomActiveChange={() => {}} onSubmit={() => {}} onCancel={() => {}} />);
  }
  assert.match(render(form, "chat"), /type="file"/);
  assert.doesNotMatch(render(form), /type="file"/);
  assert.doesNotMatch(render({ ...form, ordinaryUploads: undefined }, "chat"), /type="file"/);
  assert.doesNotMatch(render({ ...form, questions: [{ id: "password", question: "Enter your password" }] }, "chat"), /type="file"/);
});
