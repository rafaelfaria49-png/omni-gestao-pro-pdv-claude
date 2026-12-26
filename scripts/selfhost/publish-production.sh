#!/usr/bin/env bash
# Atalho: publica/rollback em produção (ver publish-release.sh e docs/deploy/selfhost/PRODUCTION_RUNBOOK.md).
#   OMNI_PRODUCTION_SSH=ubuntu@<host> OMNI_CONFIRM_PRODUCTION=<sha12> scripts/selfhost/publish-production.sh <run-id>
#   OMNI_PRODUCTION_SSH=ubuntu@<host> scripts/selfhost/publish-production.sh rollback | status | applied
exec "$(dirname "$0")/publish-release.sh" production "$@"
