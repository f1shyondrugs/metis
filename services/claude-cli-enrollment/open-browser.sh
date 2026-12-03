#!/bin/sh
set -eu
[ "$#" -eq 1 ]
case "$1" in
  https://*) ;;
  *) exit 1 ;;
esac
firefox-esr --no-remote --profile "$HOME/browser" --width 1240 --height 780 "$1" >/dev/null 2>&1 &
