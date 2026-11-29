# Settings → General → Application logs

Settings shows at most 50 events from the previous seven days per view. This is a snapshot, not a live stream or a change to source retention.

| Existing source | Settings behavior |
| --- | --- |
| `error_logs` (SQLite) | Account-only summary: timestamp, severity and reported source. Writers are web client telemetry, API catch handlers and the worker (including provider-run failures). Request-based API capture now uses the authenticated account when it can verify one. Older ownerless rows, errors without a valid request session, and other unowned records are never reclassified as host events. The allowed source labels are not evidence that each subsystem has a dedicated collector. |
| `remote_audit` (SQLite) | Account-only summary of server-side remote device operations with error, denied or unknown outcomes. Shows time, a fixed source label and error/warning severity. No action, device identifier, payload, result or error text. No contact with devices. |
| Server update history and persisted job fallback | Explicit host-admin-only view. Shows time and update status, not IDs, version labels, error text or installer logs. |
| Package updater diagnostics | Same host-only view. Shows time, an allowlisted phase and optional allowlisted error code. No tags, platform data, raw diagnostics or installer output. |

Account and host views are separate. An administrator's account view does not include another account's records. The server checks the host-admin role again for each host request. The existing error ingestion, raw error/tool diagnostics, and update diagnostics APIs remain separate from these projections.

## Not included

- Web/API/WebSocket, worker/provider, browser tools, Telegram and MCP gateway output that does not reach the scoped stores above.
- Per-run event payloads and agent trace files, automation and integration state, model usage signals, and MCP tool audit or registry change files. These are separate operational records, not additional Settings log sources.
- Desktop/Electron, updater-on-device and local remote-client log files, and any host journal, service stdout/stderr or debug output.

Settings does not start collectors, read service journals or device files, or change device permissions.
