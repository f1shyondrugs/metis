# Sidebar summary pages

Authenticated GET /api/chats?sidebar=true accepts an optional projectId (omit for All Projects, respecting hidden projects). Children inherit the root project's effective scope, without a direct database assignment. Accepted members can read and write existing and new descendants; moving the root or leaving the project changes access immediately. Private agent controls and account-bound credentials are not transferred. Without sidebar=true, the legacy flat list still defaults to 30.

| Query | Response |
| --- | --- |
| Neither ID | chats: up to 20 non-delegated roots; nextCursor; projectActivity on first page |
| parentChatId | chats: up to 5 authorized direct children; nextCursor |
| activeChatId | ancestry: authorized rows from scoped root to active chat, inclusive |

Use cursor with the same project and parent; null ends only that list. A smaller positive limit is supported. Order is pinned, last-message time (creation time fallback), then id, all descending. Invisible paths return the same empty result as nonexistent IDs. No child counts or transcripts are returned.

The sidebar fetches children only for the active path. An active node or ancestor outside a normal page is included separately, without advancing the regular page cursor. The client reserves one of the five child slots when hydrating an ancestor’s active child. Polls refresh only loaded pages. Navigation and sign-out invalidate old requests.
