# Native Linux Claude provisioning

The official Linux release installer prepares a per-installation Unix socket before registering the application services. It does not expose a TCP port, switch provider authentication, enable global agent isolation, or grant the app sudo/Docker access. Explicit managed Claude configurations remain separate. Custom source/repository installs do not implicitly supply privileged code.

The native Linux package carries the two stdlib helpers, operator code and the credential-free HTTPS npm registry obtained from the release builder's npm configuration. It does **not** redistribute Claude or run npm lifecycle scripts. On the host, Python and curl stage the exact first-party architecture tarball for 2.1.337, verify the built-in SHA-512 before reading any archive member, then install only the regular `package/claude` executable. No globally installed npm is necessary on a stable host. Linux x64 and arm64 are supported; a missing mirror artifact or wrong digest fails closed.

## Existing installations and first-hop repair

Settings starts the **currently installed** runner; an old runner cannot call a hook from a release it has not activated. For that first hop, run the following procedure once from an operator terminal. New runners do this before application service stops when the official release, runner and installed action are on trusted root-controlled paths and the runner already has root authority. Otherwise an unchanged prepared generation can be reused; changed or missing helpers require the operator. There is no package postinstall, boot-time privilege trampoline or sudoers rule.

**Standard V2 install:** Run the new official stable installer with `--prepare-claude` from the operator terminal (for example `bash metis-install.sh --prepare-claude`). It discovers the registered installation and peer, verifies the release package, and prepares only Claude. It does not replace the app or stop its services. The flag is in releases containing this feature, not v1.0.32. For custom service names, pass `--service-name NAME`.

For custom deployments or offline repair:

1. Prepare a **reviewed, root-owned release payload** in a private directory under a root-controlled ancestor (for example `/opt`). Include `scripts/claude-native-install.py` and `services/claude-native/{bridge.py,runtime.py}` from that same approved release. Do **not** sudo an app checkout, user-writable profile, temporary download script, or a copy made from such an unverified source. The offline artifact, unlike these scripts, is treated only as data.
2. Check that the selected web and worker units use the same OS identity and that the configured MCP port is correct. The service name below is the installation's base name, without `.service`. An empty systemd `User` means root. The helper independently checks existing web/worker working directories and peer UIDs. Keep an existing explicit Claude sign-in URL, enrollment socket, or CLI override; no provisioning is needed for those.
3. From the trusted payload, with distribution Bubblewrap installed, run:

```bash
service=metis-ai                         # replace with the registered base name
payload=/opt/REVIEWED-ROOT-OWNED-PAYLOAD
install_dir=$(systemctl show -p WorkingDirectory --value "$service.service")
web_user=$(systemctl show -p User --value "$service.service")
peer_uid=$(id -u "${web_user:-root}")
sudo /usr/bin/python3 -I -B "$payload/scripts/claude-native-install.py" provision \
  --install-dir "$install_dir" --service "$service" --peer-uid "$peer_uid" \
  --mcp-port 8787 --artifact /absolute/path/to/official-platform-2.1.337.tgz
```

Omit `--artifact` to use the packaged registry configuration, an operator-supplied `--registry HTTPS_ORIGIN[/path]`, or, if installed, system npm's registry. A private operator staging tree may use `--helpers /absolute/root-owned/path` for the two helper files. `--help` and `--dry-run` do not download, register or modify anything. For an existing host, confirm `systemctl is-active "metis-claude-$service.socket"` and check the socket path/owner/mode with `stat`. Socket availability alone is not proof of CLI sign-in or a completed inference.

## Verified update requirements

Each native release carries `server-requirements.json` in its verified package. On Linux the installed updater resolves requirement IDs through its own fixed actions, checks prerequisites before stopping Metis, and reuses a healthy matching Claude generation. The file cannot name executable commands, mirrors, or arbitrary OS packages. Missing manifests in older releases retain legacy preflight behavior; unknown requirements fail before activation. The updater does not elevate itself. An old runner that does not understand these requirements, or an installation requiring a trusted operator for privileged setup, still needs the first-hop procedure above.

## Health, rollback and changing gateway ports

Provisioning is successful only after the fixed installed bridge returns exactly `{"ready":true}` and exits zero for a profile-free HEALTH request, running as the registered peer. It tries up to three times, eight seconds each. Failure restores the previous pointer, registration, operator and units; a failed fresh registration removes its units and payload but retains the identity reservation and any state. Settings checks both app unit identities and directories, the effective native unit configuration, socket ownership, and HEALTH before reusing a matching generation.

For gateway rollover, use `--gateway-file /absolute/path/to/active-endpoint.json` in the operator command. Official installer/update paths detect an existing pointer in the configured MCP state directory. Its entire path must be root-controlled, not a symlink, and its content must be a version-1 explicit loopback endpoint. systemd snapshots **only this document** for each accepted connection; rotating it affects new launches, not an already running CLI. Leaving out the pointer pins the fallback port. Introducing/removing the pointer after registration requires a maintenance or Settings update; an invalid, missing, or untrusted configured pointer does not authorize an arbitrary local gateway. On systems with app-writable MCP state, use an operator-controlled pointer for manual provisioning instead of granting root access to the app's chosen file.

## Ownership and cleanup

The installation owns `/usr/local/lib/metis-claude-native/<service>`, two scoped systemd units, and a distinct non-login service identity. Its socket is `/run/metis-claude-<service>/control.sock` (0600, web UID). Only the socket is enabled. The per-connection service uses a private 0700 state directory. Generation publication uses a single atomic pointer; a running service resolves its generation before starting the runtime, so later CLI launches by that connection still use its original executable. The current and previous generations are kept. Older generations are collected on subsequent maintenance when no instance is active or starting; identical verified binaries share storage even while cleanup is deferred. Re-running the provision command with a prior approved payload can restore it. Application rollback does not automatically roll back an independently provisioned helper.

Native uninstall checks the registration and unit ownership and refuses active connections. It removes managed unit/code files only; **credentials, state, service identity and a small root-owned reservation** remain, including with application `--remove-data`. The reservation prevents another installation from adopting credentials by reusing the service name. External CLIs and external enrollment services are not removed.
