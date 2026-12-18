#!/usr/bin/env bash
# Atalho: publica/rollback no staging (ver publish-release.sh).
#   scripts/selfhost/publish-staging.sh <run-id> | rollback | status | applied
exec "$(dirname "$0")/publish-release.sh" staging "$@"
