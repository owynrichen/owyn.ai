#!/usr/bin/env bash
# Fails unless the image was signed by this repo's CI workflow on main (cosign keyless, docs/architecture/security.md).
#   scripts/verify-image.sh ghcr.io/owynrichen/owyn.ai@sha256:...
set -euo pipefail
image="${1:?usage: $0 <image>@sha256:<digest>}"
[[ "$image" =~ @sha256:[0-9a-f]{64}$ ]] || { echo "not pinned by digest: $image" >&2; exit 2; }
cosign verify \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-identity https://github.com/owynrichen/owyn.ai/.github/workflows/ci.yml@refs/heads/main \
  "$image" > /dev/null
