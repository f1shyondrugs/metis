#!/bin/sh
set -eu
umask 077
mkdir -p "$HOME"
cd "$HOME"
# A fixed PTY for the original login process. No shell is offered to the user.
# Neither PTY input nor output is logged by script.
exec /usr/bin/script -qefc 'stty -echo; exec /opt/enrollment/claude --setting-sources "" auth login' /dev/null
