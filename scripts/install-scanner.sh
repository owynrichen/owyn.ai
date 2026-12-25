#!/usr/bin/env bash
# Installs a pinned gitleaks or trivy on a Linux x64 CI runner, checked against its SHA-256 (no third-party action runs).
#   scripts/install-scanner.sh gitleaks|trivy
# To upgrade: take the version and the linux digest from the project's GitHub release.
set -euo pipefail
case "${1:-}" in
  gitleaks)
    url=https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz
    sha=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb ;;
  trivy)
    url=https://github.com/aquasecurity/trivy/releases/download/v0.77.0/trivy_0.77.0_Linux-64bit.tar.gz
    sha=c9504e6ff8184b91e8e7266c84ad8538f76347f1e5488e07cb083855883cd9a6 ;;
  *) echo "usage: $0 gitleaks|trivy" >&2; exit 2 ;;
esac
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
curl -fsSL --retry 3 -o "$tmp/scanner.tar.gz" "$url"
echo "$sha  $tmp/scanner.tar.gz" | sha256sum -c -
mkdir -p "$HOME/bin"
tar xzf "$tmp/scanner.tar.gz" -C "$HOME/bin" "$1"
if [ -n "${GITHUB_PATH:-}" ]; then echo "$HOME/bin" >> "$GITHUB_PATH"; fi
