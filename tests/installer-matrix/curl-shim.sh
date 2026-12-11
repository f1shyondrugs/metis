#!/bin/sh
# Test-only curl front end used inside the matrix containers.
#
# The unauthenticated GitHub API allows 60 requests per hour and IP. A full
# matrix run would exceed that, so the release-metadata lookups of the installer
# (releases/latest and releases/tags/<tag>) are answered from one fixture file
# that the runner fetched once from the real API. Every other request, in
# particular every download, goes to the real curl untouched.
#
# The offline case (c-offline) never installs this shim.
for arg in "$@"; do
  case "$arg" in
    https://api.github.com/repos/*/releases/latest | https://api.github.com/repos/*/releases/tags/*)
      if [ -r /matrix/api-release.json ]; then
        cat /matrix/api-release.json
        exit 0
      fi
      ;;
  esac
done
exec /usr/bin/curl "$@"
