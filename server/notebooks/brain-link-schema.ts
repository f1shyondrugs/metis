// Both ends carry their original scope, so a link never grants access or follows a reused id.
export const BRAIN_LINK_SCHEMA = `
  CREATE TABLE IF NOT EXISTS brain_page_links (
    source_scope TEXT NOT NULL, source_id TEXT NOT NULL,
    target_scope TEXT NOT NULL, target_id TEXT NOT NULL,
    PRIMARY KEY (source_scope, source_id, target_scope, target_id)
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS brain_links_target ON brain_page_links(target_scope,target_id);
  CREATE TRIGGER IF NOT EXISTS brain_links_delete_personal_page AFTER DELETE ON memories BEGIN
    DELETE FROM brain_page_links WHERE (source_scope='u:'||OLD.owner_id AND source_id=OLD.id)
      OR (target_scope='u:'||OLD.owner_id AND target_id=OLD.id);
  END;
  CREATE TRIGGER IF NOT EXISTS brain_links_delete_project AFTER DELETE ON projects BEGIN
    DELETE FROM brain_page_links WHERE source_scope='p:'||OLD.id OR target_scope='p:'||OLD.id;
  END;
  CREATE TRIGGER IF NOT EXISTS brain_links_delete_user AFTER DELETE ON users BEGIN
    DELETE FROM brain_page_links WHERE source_scope='u:'||OLD.id OR target_scope='u:'||OLD.id;
  END;
`;
