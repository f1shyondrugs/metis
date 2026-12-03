# Provider runtime updates

Under **Settings → Models → Versions**, host administrators can control
**Auto-update** per managed runtime. It is on by default. Saving or enabling a
provider connection makes its runtimes eligible for the worker’s background
scan; first use also checks independently. Disabled and incomplete OAuth
connections are not provisioned. Missing runtimes can be installed on first
use even when upgrades are off. A version entered explicitly pins the runtime
and turns auto-updates off; updating manually without a pin does not turn an
existing opt-out back on.

| Provider | Managed runtimes |
| --- | --- |
| Codex | Codex CLI, Codex SDK |
| Claude Code | Claude Agent SDK and its packaged binary |
| Cursor | Cursor SDK |

Grok Build and OpenCode are temporarily unavailable. New requests and runtime
management are blocked, and saved connections and profiles are preserved for
future re-enablement. Generic xAI and OpenAI-compatible connections remain
independent.

The standalone vendor-owned Cursor Agent and Antigravity executables retain
their existing explicit vendor update action. An operator-provisioned standalone
Claude executable is separate from the SDK and its packaged binary. Bundled
runtimes remain available for bootstrap and recovery; they are not removed from
the application release.

New releases are installed in a staging directory without npm lifecycle
scripts. The package version and executable or SDK exports are checked before
a single atomic pointer change. SDK upgrades follow the application’s bundled
compatibility band: same major after 1.0, same minor before 1.0, and never an
older release than the bundle. Checks are throttled, failed checks preserve the
previous working version, and worker/API installations coordinate through a
shared lease. Previous releases are retained so existing jobs can keep using
them. The worker does not need a restart for a new job to use a verified
release.

The chat activity line shows the specific runtime being prepared if a new
agent run has to wait on it. It returns to the normal starting state before
the actual agent starts.
