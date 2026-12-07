# Protected browser and console logins

Metis can request credentials through a protected form in the chat question frame.
The browser sends the values to the protected input endpoint; the model receives
only completion status. Ordinary question forms reject password, token and login
identity requests. After protected input, the waiting agent resumes its original
job, submits the website login when appropriate and checks the actual result.
A completed input request alone does not prove successful authentication.

## Usage and storage

Ask the agent to open an HTTPS login page. `browser_request_login` requests
`password`, `username` or `email` fields, with optional selectors identifying
visible controls. For school/tenant selection or other public preliminary steps,
the private browser returns `protected_browser_ready`. Complete those steps in
that context and request the visible credential fields again. Protected clicks and waits accept a selector or visible text; ambiguous or stale controls return a control-specific diagnostic instead of asking for credentials again. A missing HTTPS tab, a lost private session, and an unavailable credential service are distinct failures.

Waiting for an active protected question has no user-facing time limit, including
website credentials, SSH, local su/sudo and MCP connection fields. Browser input
keeps its original page and field binding. For a manual console form Metis
reopens the verified prompt at submission and compares the full target, including
the SSH host key, before sending a password. Cancelling or replacing the question,
a changed target, or a lost credential-service session is not permission to log in.
This form lifetime does not change how long entered credentials are stored.

The form's **Save permanently** choice starts unchecked. Without it, encrypted
values exist only in memory for the same owner, chat and target, for at most
24 hours, ending on broker restart or chat deletion. Selecting it saves an
encrypted record per owner and exact HTTPS origin. Settings → Security →
Credential vault lists saved browser and console entries and supports replacement
and deletion. The + button creates Website, SSH and Local terminal logins. Website entries use an HTTPS sign-in address and optional username/email; paths normalize to the exact origin. SSH entries use host, port and account, show the checked host-key fingerprint for verification, and bind the password to that exact key. Local terminal entries use a target account and su/sudo method on the Metis server; checking the target identifies the actual password account (the target for su, the console service account for sudo). Checking a target never creates or replaces a console. Save rechecks its exact binding, so a changed host key or target rejects the draft. Existing entries are never overwritten by Add. Draft values remain in the form after a failed save and are cleared on success or cancellation. Changing a login identity does not silently reuse a password bound
to a different identity. Multiple accounts or tenants sharing one login origin
are not separate saved profiles.

Credential inputs inside a native `<form>` require an HTTPS, same-origin POST destination. React login forms must declare matching `method="post"` and `action` attributes even when JavaScript submits JSON with `fetch`; otherwise the browser defaults to GET and protected input correctly returns `unsafe_target` before filling. The Metis sign-in form declares `/api/auth` as its POST destination.\n\nThe browser-login service keeps its own Chromium context; it does not copy the
ordinary browser's profile, cookies or local storage. A successful login must be
verified there. Rejected credentials stop the login attempt; CAPTCHA and MFA
remain website-controlled steps.

Agents can discover usable saved entries with `credential_vault_list`, which returns account-scoped routing metadata and the matching login tool, without passwords, tokens or credential envelopes. The tool is bound to the current owner, chat and running-job lease. Website entries are consumed through `browser_request_login`; SSH and local entries through `console_connect` / `console_authenticate`, followed by `console_read` and `console_command`. This enables saved credentials within their supported sign-in workflow; it does not export secrets to arbitrary commands or grant access to additional targets.

The Named entries section stores a title and typed fields. Custom values remain encrypted under an account- and entry-bound envelope. Blank values on edits preserve existing values; a new or retyped field must be entered again. The older Website and Console sign-in bindings appear as named entries without changing their original credential envelopes. Their built-in login fields and deletion are still managed in Saved logins.

The optional `namedEntries` tool result includes stable IDs, titles, supported field descriptors and opaque reference strings. Pass an exact listed `credential_refs` value to the matching login tool (one reference per requested browser field; a console accepts one password reference). A typical fixture reference is `{{credentials.browser.f88a7a5e-d345-48a5-b44f-35df4149a552.password}}`. Titles are not lookup keys. References are whole fields, never substring templates or printable secret values. The previous `credential_id` remains available, but cannot be used together with references. MCP references select an existing environment slot on its explicitly named connection for protected replacement; ordinary MCP calls already use that connection’s saved environment. The protected adapter checks the entry, account, destination and, for SSH, the host key before using the saved login. Named references are not secret values and never fall back to a different entry. Custom fields do not have a login adapter. Legacy engines and calls without a reference retain their previous behavior.

For an authorized console task, check `credential_vault_list` before suggesting a manual fallback. A failed listing or a partial result that lists `console` as unavailable does not mean the vault is empty. Console preparation checks the account index separately from the broker result: a known missing match, an unavailable index, and an unverified target are distinct. Only the broker can approve credential reuse or report a verified password prompt. Local sudo policy denials return `console_policy_blocked` without the raw terminal output or an input form.

Console credentials use the same protected form and encrypted storage. They bind
to the SSH host, account, authentication method and host key, or to a local PAM
account/method. `console_connect`, `console_authenticate` and
`console_request_password` request protected authentication; ordinary
`console_command` input must never contain a password. Local console authentication always starts a fixed su/sudo binary in a fresh
broker-owned PTY. Reauthentication closes the previous local console and loses
its shell state. sudo authenticates the console service account; su authenticates
the target account, under existing OS policy. Protected elevation inside an
existing SSH session is unavailable: connect directly to the intended SSH account.
The service never sends authentication commands or passwords to an arbitrary
program already running in a terminal.

## Deployment prerequisites

This feature requires configured Linux credential services; copying the UI alone
is insufficient. Operators can choose either deployment mode:

- **Trusted root:** set `METIS_PROTECTED_LOGIN_MODE=trusted-root` on the app,
  worker and browser-login service. Leave `METIS_NATIVE_ISOLATION` unset or
  `0` to retain existing root execution, HOME workspaces and provider sessions.
  Root access is a supported operator choice. This mode preserves encrypted
  storage, account and target binding, protected forms and the peer-PID broker;
  it does not isolate a root-capable agent from host processes or local keys.
- **Isolated native execution:** set `METIS_NATIVE_ISOLATION=1` after completing
  the separate workspace and service-identity setup below. Explicit isolation
  remains authoritative and never falls back to trusted root after a failure.

Without an explicit deployment mode, protected login requests and the credential
engine remain unavailable. Modes are operator configuration, never chat-request
overrides. The templates under `services/browser-login/` and
`services/secure-console/` document the service topology. Adapt their Node,
release, browser-runtime, working-directory and unit paths to the installation.
They are templates for operator installation, not an automatic installer step.

- Run the browser engine as a dedicated non-root `metis-browser-login` identity.
  Give the console service its separate `metis-console` identity. Keep their
  state directories private and application/release code immutable to these
  service identities. The dedicated browser identity also keeps Chromium's
  sandbox usable when the main Metis app and its agents deliberately run as root.
- Provision a 32-byte master key through systemd `LoadCredential=login.key:...`.
  A fresh installation needs a new key; upgrades and rollbacks must retain the
  existing key and encrypted database. Never regenerate an existing key.
- Point `METIS_BROWSER_LOGIN_APP_UNIT` at the actual app systemd unit. The peer
  broker accepts only that unit's current kernel-reported MainPID via
  `SO_PEERCRED`; sharing the Unix group or an MCP bearer does not authorize use.
- Start the real app HTTP engine directly with Node and the TypeScript loader,
  with inspector activation disabled (`--disable-sigusr1`). The included
  `app-start.conf` illustrates this requirement. Keep Linux Yama ptrace
  restrictions enabled; a wrapper process must not become the trusted MainPID.
- Use the public socket `/run/metis-browser-login/client.sock`, or configure
  `METIS_BROWSER_LOGIN_SOCKET` for the app. Only the broker may access the
  private engine socket and encrypted SQLite state.

For operators selecting isolated native execution, provider children must not
read application secrets or request a privileged parent file read. See [NATIVE-RUNTIME-ISOLATION.md](NATIVE-RUNTIME-ISOLATION.md)
for Bubblewrap, immutable code, per-owner writable mounts, gateway edit receipts
and systemd hardening requirements. Linux native execution fails closed when
that boundary cannot be established. This does not establish an equivalent OS
boundary on Windows or macOS. Configure and test the full deployment before
enabling protected credential use. Provision Bubblewrap, user namespaces, an
unprivileged service identity, immutable code and a separate writable workspace
first. Set `METIS_NATIVE_ISOLATION=1` on app, worker and credential services
together, restart the worker only when idle, and verify all native providers
before allowing protected logins in isolated mode. Do not enable isolated mode
on an old HOME workspace without migrating that workspace. Once enabled,
isolation failures stop execution; they never retry outside the namespace.
Trusted-root mode does not require that native-workspace migration.

Set `METIS_BROWSER_LOGIN_NODE` to the installation's Node.js 22+ executable if
`node` is not on the credential service's PATH. The launcher resolves that
configured executable instead of assuming a machine-specific toolchain path.

## Navigation and SSO

The private browser uses a DNS-checked public-network proxy and Chromium sandbox.
Private addresses, unsupported ports, arbitrary JavaScript, downloads, browser
batches are unavailable in protected sessions. Screenshots and live image streams show the actual page without additional sensitive-field masking or sensitive-value capture restrictions.
Passwords, tokens and known secret representations remain redacted throughout browser output. Login identities and declared navigation targets are not blanket-replaced inside HTTP(S) URL paths; embedded private query/fragment values and form field values remain concealed. A value also observed as a password or session secret always remains secret, even when it matches a profile name.\nKnown secret representations and sensitive form values are redacted from DOM
results. This is not a universal information-flow guarantee against a malicious
login site; the trusted site necessarily receives the credentials it accepts.

The application also retains the last explicitly opened HTTPS entry origin for that tab. It may join the declared SSO return sites when a new private session is created; page redirects cannot add origins, and callers cannot override this with tool arguments. This supports an entry → login → SSO relay → entry flow without forwarding passwords away from the exact credential origin.\n\nHTTPS return origins explicitly declared in the initial login URL may be used
for navigation without forwarding password values. For a reviewed SSO flow that
requires another exact origin, an operator can set
`METIS_BROWSER_LOGIN_RETURN_ORIGINS_FILE` to a root-owned JSON file, for example:

```json
{
  "https://login.example.test": ["https://app.example.test"]
}
```

Every parent directory must also be root-owned and not writable by group/others;
symlinks are rejected. The service snapshots this configuration at startup, so a
reviewed change requires a restart and a fresh private login session. There is no
wildcard, model-supplied override or cross-origin password-forwarding permission.
Redirect hops and embedded frame navigation remain subject to the guard.
Unsupported worker targets are closed rather than resumed; failed inspection
closes the protected context. Pre-login public resources may be replayed locally
from the bounded session cache instead of making new third-party requests after
credential entry.

Protected screenshots and frame capture require the deployed credential service to include the screenshot handler, not just an updated web app. After updating its immutable code, restart that service during a coordinated refresh of protected tabs; keep its existing encryption key and state directory. Unsupported downloads, file transfers and batches remain blocked.\n\nThe protected browser exposes a single page. Links and forms targeting a new window, including scripted `window.open`, continue in that already guarded page. This preserves native SSO cookies, redirects and form bodies instead of silently closing the new window. It does not expand allowed origins or bypass request/redirect checks. An unapproved cross-origin link returns `navigation_blocked`; add the reviewed exact SSO destination to the operator-owned return-origin configuration before starting a fresh session.

Closing the protected tab returns to the ordinary browser without copying private cookies or page state. Listing tabs uses metadata rather than requesting a forbidden private screenshot. A blocked navigation returns a fixed actionable error instead of a successful empty page. Unsupported workers close the credential context while still paused.\n\nOrdinary and protected browser screenshots and live images show the actual rendered page. Metis does not add field masks, scan for reflected sensitive values, or block capture when field inspection is unavailable. Password controls retain the website's native concealment. Images are captured from the actual private browser, retaining account/chat isolation, and never substituted with a stale ordinary tab. Hidden fields remain redacted throughout DOM results. Image capture does not retain a history of sensitive field values. The private login target and entry origin come from trusted app-owned tab state, independent of redacted display URLs.\n\n## Verification and rollback

Run `pnpm run test:protected-login`, `pnpm run typecheck`, the complete test suite
and `pnpm run build` against the contributed tree with isolated test data.
The login regressions exercise private preliminary steps, field readiness,
credential ownership, encrypted v1 compatibility, secret-free job continuation,
SSO redirects and browser form submission. Native isolation and console tests
have additional Linux prerequisites; report unsupported cases explicitly.
Synthetic fixtures do not prove a particular external website's login succeeds.

Roll back app code, browser service code and compatible unit configuration
together. Preserve encrypted databases and the corresponding master key. Private
browser sessions and chat-only credentials are transient; persistent encrypted
records remain reusable when the compatible service returns.
