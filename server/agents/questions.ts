// Compatibility import path; all question state lives in the SQLite implementation.
export type { AgentQuestion, QuestionOption } from "../../shared/domain/chat/question-contract";
export { createPendingQuestion, resolveQuestion, getPendingQuestion, questionLimits, cancelQuestion, deletePendingQuestion } from "../db/db-questions";
