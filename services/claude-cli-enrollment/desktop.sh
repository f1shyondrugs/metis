#!/bin/sh
# One official CLI and one private browser, sharing a network namespace only
# with their own loopback callback. This is not a shell exposed to the user.
set -eu
[ "$(id -u)" -ne 0 ]
export HOME=/tmp/enrollment-home
export DISPLAY=:77
export PATH=/opt/enrollment/bin:/usr/bin:/bin
export BROWSER=/opt/enrollment/bin/xdg-open
export XAUTHORITY="$HOME/.Xauthority"
export MOZ_CRASHREPORTER_DISABLE=1
umask 077
mkdir -p "$HOME/browser" "$HOME/.config" "$HOME/.mozilla/firefox"
cat > "$HOME/.mozilla/firefox/profiles.ini" <<EOF
[General]
StartWithLastProfile=1
[Profile0]
Name=enrollment
IsRelative=0
Path=$HOME/browser
Default=1
EOF
cat > "$HOME/browser/user.js" <<'EOF'
user_pref("network.proxy.type", 1);
user_pref("network.proxy.http", "127.0.0.1");
user_pref("network.proxy.http_port", 3128);
user_pref("network.proxy.ssl", "127.0.0.1");
user_pref("network.proxy.ssl_port", 3128);
user_pref("network.proxy.no_proxies_on", "localhost,127.0.0.1,::1");
user_pref("network.trr.mode", 5);
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("browser.aboutwelcome.enabled", false);
user_pref("browser.startup.homepage_override.mstone", "ignore");
user_pref("datareporting.healthreport.uploadEnabled", false);
EOF
xauth add "$DISPLAY" . "$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
Xvfb "$DISPLAY" -screen 0 1280x820x24 -auth "$XAUTHORITY" -nolisten tcp &
display_pid=$!
socat TCP-LISTEN:3128,bind=127.0.0.1,reuseaddr,fork UNIX-CONNECT:/bridge/egress.sock &
proxy_pid=$!
trap 'kill "$display_pid" "$proxy_pid" ${vnc_pid:-} 2>/dev/null || true' EXIT
n=0
while [ ! -S /tmp/.X11-unix/X77 ]; do
  n=$((n + 1)); [ "$n" -lt 100 ] || exit 1; sleep 0.1
done
# No clipboard bridge or exposed host port. Only the private container loopback
# accepts display traffic, reached by the fixed broker exec command.
x11vnc -display "$DISPLAY" -auth "$XAUTHORITY" -listen 127.0.0.1 -localhost -rfbport 5900 \
    -forever -nopw -nosel -noprimary -noclipboard -quiet &
vnc_pid=$!
export HTTPS_PROXY=http://127.0.0.1:3128 HTTP_PROXY=http://127.0.0.1:3128
export https_proxy="$HTTPS_PROXY" http_proxy="$HTTP_PROXY"
export NO_PROXY=127.0.0.1,localhost,::1 no_proxy=127.0.0.1,localhost,::1
export DISABLE_AUTOUPDATER=1
# If Anthropic offers a manual code fallback, this is its own CLI receiving it
# in the private desktop, not a Metis form or an API.
xterm -geometry 112x30+40+40 -T "Official Claude Code sign-in" \
    -e /opt/enrollment/claude --setting-sources "" auth login
