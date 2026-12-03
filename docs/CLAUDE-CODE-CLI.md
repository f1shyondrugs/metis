# Claude Code CLI subscription login

Each **Settings → Providers → Claude Code → Official CLI login (subscription)**
connection has its own official Claude Code profile. For example, save separate
Personal and Work connections and choose the desired connection in the model
picker. Existing experimental OAuth connections are independent and unchanged.

## User flow with browser sign-in configured

1. Name the connection and select **Save and continue**.
2. Select **Open Claude Code sign-in**. Complete the original Claude Code sign-in
   on the server operator’s separate, trusted enrollment service in the new tab.
3. Return to this connection and select **Check sign-in**. This checks account
   status without sending a model prompt. Repeat independently for each account.

The sign-in button is only shown when the operator has configured a sign-in
service. Metis itself does not host that service, perform OAuth exchanges for
the CLI, receive authorization codes, or collect credentials or session tokens.

## Operator setup

1. Enable Linux [native runtime isolation](./NATIVE-RUNTIME-ISOLATION.md) on the
   web and worker services. Give the owner a workspace outside protected app and
   credential directories. Install an unmodified official Claude Code native
   executable (v2.1.268 or newer) at a root-owned, non-group/world-writable system
   path under `/usr`. Set `METIS_CLAUDE_CODE_CLI` to its absolute path on both
   services. This authentication method does not use the executable bundled in
   the SDK.
2. For browser enrollment, configure `METIS_CLAUDE_CLI_SIGN_IN_URL` on the web
   service to the exact HTTPS endpoint of your enrollment service, without
   query, fragment, or credentials. Metis appends a non-secret `connection`
   UUID. The enrollment service must independently authenticate the user and
   verify that they own that exact Claude Code CLI connection before doing
   anything with its profile. An ID in a URL is not authentication. Run the
   original Claude Code UI in an isolated session whose browser can complete
   Anthropic’s native login; do not copy credentials, implement a replacement
   OAuth client, or proxy credentials into Metis.
3. Each connection’s `CLAUDE_CONFIG_DIR` is
   `CHAT_DATA_DIR/native-runtime/<owner-id>/claude-cli/<connection-id>`.
   Only the selected profile is mounted for a turn. Use the same owner-bound
   data root and permitted service identity for provisioning, web and worker.
   To provision manually as an operator, use the configured official binary's
   `claude auth login` (or its `/login`) within a trusted terminal for that
   profile. For subscription use, do not select Console API billing or use
   `--console`. End users do not need SSH when the service in step 2 exists.

If you set up a profile on a pre-release build with one profile per Metis
account, sign in again for its saved connection. The old profile is not read,
migrated or deleted automatically. Renaming a connection does not change its
profile directory. Deleting a connection detaches it; it does not delete the
CLI-owned profile.

Metis checks the same executable and profile immediately before every turn.
It does not inject API keys or subscription tokens, read the credential file, or
use the host's default CLI profile. Model availability uses the existing
Claude Code registry pending runtime model metadata; this login option does not
introduce or guarantee additional models.

For distribution or hosting, review Anthropic’s
[Claude Code integration terms](https://code.claude.com/docs/en/legal-and-compliance).
The application setting does not itself constitute approval.
