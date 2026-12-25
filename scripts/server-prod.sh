#!/usr/bin/env bash
# Local session server with exactly the prod settings (docs/architecture/deploy.md#local-run): the non-secret env from
# the prod overlay (scripts/prod-env.ts) plus the SOPS-decrypted secrets, in this process's memory only (never on disk).
#   npm run server:prod            # port 3000, watch mode
#   PORT=3100 npm run server:prod
# Its output goes through scripts/redact.ts, which masks every secret it was given.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a
eval "$(sops -d --extract '["stringData"]' --output-type dotenv deploy/k8s/overlays/prod/secret.enc.yaml)"
eval "$(node_modules/.bin/tsx scripts/prod-env.ts)"
set +a
exec node_modules/.bin/tsx scripts/redact.ts node_modules/.bin/tsx watch server/src/main.ts
