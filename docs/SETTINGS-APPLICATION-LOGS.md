# Settings → General → Application logs

Settings shows at most 50 events per view. Choose the most recent hour, 24 hours, or seven days for either scope. This is a snapshot, not a live stream or a change to source retention.

| Existing source | Settings behavior |
| --- | --- |
| `error_logs` (SQLite) | Account-only summary: timestamp, severity and reported source. Writers are web client telemetry, API catch handlers and the worker (including provider-run failures). Request-based API capture now uses the authenticated account when it can verify one. Older ownerless rows, errors without a valid request session, and other unowned records are never reclassified as host events. The allowed source labels are not evidence that each subsystem has a dedicated collector. |
| `remote_audit` (SQLite) | Account-only summary of server-side remote device operations with completed, error, denied or unknown outcomes. Shows time, a fixed source label and severity. No action, device identifier, payload, result or error text. No contact with devices. |
| `jobs` (SQLite) | Account-only terminal agent outcomes in personal, non-incognito chats. No prompts, chat or run identifiers. |
| `automation_runs` (SQLite) | Account-only completion metadata for retained personal automation runs whose execution chat is also personal, non-incognito and owned by the account. No names, prompts or result/error text. This is separate from the linked agent outcome and does not change run retention. |
| Server update history and persisted job fallback | Explicit host-admin-only view. Shows time and update status, not IDs, version labels, error text or installer logs. |
| Package updater diagnostics | Same host-only view. Shows time, an allowlisted phase and optional allowlisted error code. No tags, platform data, raw diagnostics or installer output. |

Host administrators also have a **Host services** view on native Linux/systemd. It uses the installation's existing service name and its `-worker` and `-mcp` companion units, projects time, component and severity only, and reports when the journal cannot be read. It does not grant journal permissions or expose service messages.

Recent native desktop builds also expose **This desktop**, a local, in-memory history of connection transitions for the current server pairing. It does not read client log files, copy another pairing's events, or upload data. Earlier clients do not expose this scope.

Account and host views are separate. An administrator's account view does not include another account's records. The server checks the host-admin role again for each host request. The existing error ingestion, raw error/tool diagnostics, and update diagnostics APIs remain separate from these projections.

## Not included

- Web/API/WebSocket, worker/provider, browser tools, Telegram and MCP gateway output that does not reach the scoped stores above.
- Per-run event payloads and agent trace files, raw automation and integration state, model usage signals, and MCP tool audit or registry change files. These are separate operational records, not additional Settings log sources.
- Desktop/Electron, updater-on-device and local remote-client log files, plus raw host journal messages, stdout/stderr and debug output.

Settings does not start collectors, read device files, change device permissions, or grant additional host access.
