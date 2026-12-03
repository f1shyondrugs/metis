# Claude Code CLI subscription login

**Settings → Providers → Claude Code → Official CLI login (subscription)** attaches
to an official Claude Code profile provisioned on the server. It is separate
from the existing experimental OAuth connection and the Anthropic API provider.
A Metis account has one CLI connection and one active sign-in in that CLI
profile. Other Metis accounts have independent profiles.

## Operator setup

1. Enable the Linux [native runtime isolation](./NATIVE-RUNTIME-ISOLATION.md) on
   the web and worker services. Give the owner a workspace outside protected
   application and credential directories. Install an unmodified official
   Claude Code native executable (v2.1.268 or newer) at a root-owned,
   non-group/world-writable system path under `/usr`. Set
   `METIS_CLAUDE_CODE_CLI` to its absolute path on both services. The SDK's
   bundled executable is not used for this connection.
2. Provision the private profile for that Metis owner under
   `CHAT_DATA_DIR/native-runtime/<owner-id>/claude-cli`. The app and worker
   must use the same owner-bound data root and permitted service identity.
   In a trusted terminal for that runtime, set `CLAUDE_CONFIG_DIR` to this
   exact directory and sign in using the configured executable's
   `claude auth login` (or its interactive `/login`). For subscription use
   do not select Console API billing or use `--console`. The user completes
   Anthropic’s authorization directly. Do not copy tokens or credential files
   into Metis or use one user's CLI profile for another.
3. Save the official CLI connection and use **Test connection**. It checks
   the CLI's actual auth method without sending a model prompt. Start a test
   chat only after that succeeds and confirm its meter in Claude's Usage
   settings if needed. If login expires or the CLI reports a non-subscription
   auth method, renew in that same CLI profile.

Metis does not host a sign-in UI for this method or collect Claude credentials.
The runtime checks the same executable and profile immediately before every turn.
It does not inject API keys or subscription tokens, read the credential file, or
use the host's default CLI profile. Model availability uses the existing
Claude Code registry pending runtime model metadata; this login option does not
introduce or guarantee additional models.

For distribution or hosting, review Anthropic’s
[Claude Code integration terms](https://code.claude.com/docs/en/legal-and-compliance).
The application setting does not itself constitute approval.
