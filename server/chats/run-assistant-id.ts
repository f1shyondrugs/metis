/**
 * Stable assistant message identity for a submitted run.
 *
 * The browser shows an optimistic assistant placeholder as soon as the user
 * sends. When the server stored its answer under a different random id, the
 * placeholder and the persisted message could both stay visible until reload
 * whenever a transcript checkpoint arrived before the stream's assistantId
 * event. Using the client's id for the first assistant message of the job makes
 * the placeholder and the stored message the same entry in every order.
 */
const CLIENT_ASSISTANT_ID = /^a-[A-Za-z0-9-]{8,100}$/;

/** Accept only the client's optimistic id shape; anything else is ignored. */
export function clientAssistantMessageId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const id = value.trim();
  return CLIENT_ASSISTANT_ID.test(id) ? id : undefined;
}

/**
 * The assistant id for one attempt of a job. The requested id is used only for
 * the first attempt: once a message with that id exists in the chat (retry,
 * resumed or continued attempt), a fresh id keeps earlier output intact.
 */
export function runAssistantMessageId(
  job: { assistantMessageId?: string },
  messageExists: (id: string) => boolean,
  fresh: () => string = () => crypto.randomUUID(),
): string {
  const requested = clientAssistantMessageId(job.assistantMessageId);
  if (requested && !messageExists(requested)) return requested;
  return fresh();
}
