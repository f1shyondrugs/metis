import { createHash, randomBytes } from "node:crypto";
import type { PortableChatTranscript } from "@/features/chat/session/chat-transcript";
import { savePrivateTranscript } from "@/server/chats/chat-transcript-store";
import { getSetupTranscriptOwnerId, SETUP_IMPORT_CODE_KEY } from "@/server/auth/setup";
import { getDatabase, transaction } from "@/server/db/sqlite";
import { isHostAdmin } from "@/server/auth/user-access";

const CODE_LIFETIME_MS = 15 * 60_000;
const codeHash = (code: string) => createHash("sha256").update(code, "ascii").digest("hex");

export function issueSetupTranscriptCode(ownerId: string, now = Date.now()) {
  return transaction(() => {
    if (getSetupTranscriptOwnerId() !== ownerId || !isHostAdmin(ownerId)) return null;
    const code = randomBytes(32).toString("base64url");
    const expiresAt = now + CODE_LIFETIME_MS;
    getDatabase().prepare("INSERT OR REPLACE INTO meta (key,value) VALUES (?,?)")
      .run(SETUP_IMPORT_CODE_KEY, JSON.stringify({ hash: codeHash(code), expiresAt }));
    return { code, expiresAt };
  });
}

export function eligibleSetupTranscriptOwner(code: string, now = Date.now()) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(code)) return null;
  const owner = getSetupTranscriptOwnerId();
  if (!owner || !isHostAdmin(owner)) return null;
  const row = getDatabase().prepare("SELECT value FROM meta WHERE key = ? AND json_extract(value, '$.hash') = ? AND json_extract(value, '$.expiresAt') > ?")
    .get(SETUP_IMPORT_CODE_KEY, codeHash(code), now);
  return row ? owner : null;
}

export function redeemSetupTranscriptCode(code: string, chats: PortableChatTranscript[]) {
  return transaction(() => {
    // Recheck after reading the body: another upload, regeneration, or Finish may have won.
    const owner = eligibleSetupTranscriptOwner(code);
    if (!owner) return null;
    const ids = chats.map(chat => savePrivateTranscript(owner, chat));
    getDatabase().prepare("DELETE FROM meta WHERE key = ?").run(SETUP_IMPORT_CODE_KEY);
    return ids;
  });
}
