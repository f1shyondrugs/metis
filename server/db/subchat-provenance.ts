// Only Metis delegation jobs establish Sub-chat provenance. Keep the predicate
// independent of parent visibility so a deleted parent does not make a child
// discoverable or assignable as a standalone chat.
export const METIS_SUBCHAT_JOB_SQL = `
  json_type(j.data, '$.parentChatId') = 'text'
  AND json_extract(j.data, '$.parentChatId') <> ''
  AND json_type(j.data, '$.parentJobId') = 'text'
  AND json_type(j.data, '$.subagentDedupeId') = 'text'
  AND coalesce(json_extract(j.data, '$.incognito'), 0) = 0`;

export function hasMetisSubchatOriginSql(chat: "c" | "chat_list") {
  return `(EXISTS (SELECT 1 FROM metis_subchat_edges e WHERE e.child_id=${chat}.id) OR EXISTS (SELECT 1 FROM jobs j
    WHERE j.chat_id = ${chat}.id AND j.user_id = ${chat}.owner_id
      AND json_extract(j.data, '$.parentChatId') <> j.chat_id
      AND ${METIS_SUBCHAT_JOB_SQL}))`;
}
