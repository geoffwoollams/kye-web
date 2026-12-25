#!/bin/sh
# Runs Node: the installed one, or the one in the official container without network access.
# KYE_TMP is a folder that both can use for output.
root=$(cd "$(dirname "$0")/.." && pwd)
if command -v node >/dev/null; then exec node "$@"; fi
[ -n "$KYE_TMP" ] && set -- -v "$KYE_TMP:$KYE_TMP" node:24-slim node "$@" || set -- node:24-slim node "$@"
exec docker run --rm --init --network none --user "$(id -u):$(id -g)" -v "$root:$root" -w "$PWD" "$@"
