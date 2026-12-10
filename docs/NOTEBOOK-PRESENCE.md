# Notebook presence and following

The notebook header shows Live editing status and account avatars only when another distinct account is present in the currently open document. It stays absent for solo use, the file-tree overview and participants in other notes; the same account in several tabs/devices counts once. Filter sessions by document before deduplicating accounts, so another tab in a different note cannot hide a matching participant. Presence transport stays active while the bar is hidden, allowing it to appear/disappear as people arrive or leave. Recovery notices and explicit Retry after an authentication rejection remain available independently of the participant row; document save/conflict status stays in NoteDocument. File-tree participant markers and authorized cross-note following remain available.

The project breadcrumb and notebook tree reuse NotebookProjectIcon for the saved colored glyph or uploaded project logo, with a folder fallback for No Project. No project name or brand-specific icon is hardcoded.

Hover, click or keyboard-open an avatar to see the saved profile image, display name, account username and current note. Follow starts location following for that notebook window, including authorized note changes, normalized scroll position and short click markers. Profile colors come from the saved image/crop; GIF color uses its first frame. Avatar framing and animated image bytes are retained.

Following shows an inset border and a Following/avatar/username pill in the sampled profile color. Stop, Escape, an own document click, typing, wheel/touch interaction or explicit notebook navigation ends it. Moving the mouse or opening a participant card alone keeps it active. Escape is consumed so it does not dismiss an outer workspace or trigger an unrelated shortcut.

Before changing notes, following uses the existing NoteDocument flush path. An unconfirmed save or conflict keeps the local document/draft and stops following with a message. Pending navigations carry a cancellation predicate: a late response cannot reopen a followed note after the viewer stops, navigates elsewhere or the leader changes A → B → A before earlier requests finish.

## Transport and permissions

- Location presence uses authenticated `/ws/notes?presence=1` over the existing notes WebSocket proxy path. Document updates remain on the existing Hocuspocus channel.
- The server derives identity from the account/session and saved profile. Notes are validated for sender and recipient; outgoing data rechecks session/project access. Private, archived and unavailable notes are not announced. An unauthorized follower is stopped without disclosure of the target ID/title.
- Presence is in memory only, removed on disconnect or heartbeat timeout. It carries note identity/title, scroll fraction and bounded click coordinates. It records no document text, clipboard contents, keystrokes or activity history.
- `/api/notes/presence/avatar/[userId]` reuses existing project-peer profile visibility and rechecks access before conditional 304 responses.
- Connections/messages are bounded, view updates go to followers, metadata/profile refreshes are coalesced, and mutual follow cycles are rejected.

The browser waits for an account-bound presence snapshot before reporting the connection as live. A missing handshake (10 seconds) or missing subsequent server packets (20 seconds) closes the stale socket and retries with bounded backoff. Transient network errors recover automatically, rate-limit responses wait at least 10 seconds, and an authentication rejection waits for explicit Retry after sign-in. Returning online or to the visible page wakes a pending connection. Late events from replaced sockets cannot update the UI. Follow remains stopped after a disconnect; document drafts are independent.

Outgoing scroll fractions are clamped to 0–1, including elastic overscroll and changing/zero-size page dimensions. The server retains strict validation of incoming view data.

Older clients need a fresh browser load to announce notebook-wide presence. Following synchronizes location; document edits retain the existing authorized collaborative editor.

## Implementation owners

`shared/domain/notebooks/notebook-presence.ts` defines the wire contract. `notebook-presence-server.ts` owns authentication and visibility. `note-participant.ts` owns profile projection and bounded/cached color sampling. `features/notebooks/use-notebook-presence.ts` owns cancellation and synchronization; the presence bar/context keep draft persistence independent.

## Verification

`tests/notebook-presence.test.ts` uses real WebSockets with isolated accounts/notes. It covers cross-note discovery, canonical profiles/colors, followed views, private transitions, revoked access, protected/conditional images, spoofing, origin/auth checks, cycles, malformed inputs and cropped image color.

Existing collaboration regressions retain concurrent/offline merges, durable save confirmation and revoked-write/outgoing-data protection. The two-account browser fixture uses actual NotesWorkspace, authenticated API handlers, Hocuspocus and the presence server with synthetic profiles. Production data is not used.
