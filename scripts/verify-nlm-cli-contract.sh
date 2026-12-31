#!/usr/bin/env bash
set -euo pipefail

exec node packages/infrastructure/dist/sync/verify-nlm-cli-contract-cli.js "$@"
