#!/bin/sh
set -eu
[ "$(id -u)" -ne 0 ]
umask 077
mkdir -p "$HOME"
exec /usr/bin/socat TCP-LISTEN:3128,bind=127.0.0.1,reuseaddr,fork UNIX-CONNECT:/bridge/egress.sock
