#!/usr/bin/env bash
# Fills the cluster volume pocket-tts-voice (deploy/k8s/components/pocket-tts) with the local Pocket TTS model cache
# (gated weights included, fetched by pocket_fetch.py) and Owyn's voice file from the share. No token leaves this
# machine. Run from the repo, with kubectl access; safe to run again. docs/architecture/tts.md, "The cluster volume".
set -euo pipefail
cd "$(dirname "$0")/../.."
ns=owyn-ai
pod=pocket-tts-fill
image=docker.io/library/busybox:1.37@sha256:5b0da975d434fb4475a57a353c505122dffbe8b066b7414a3a4391e20bc41028
models="$HOME/.cache/owyn-voice/pocket-models"
share="$(node tools/art-share.mjs paths | node -e 'const p = JSON.parse(require("fs").readFileSync(0)); console.log(require("path").dirname(p.dev.review))')"
voice="$share/voice/pocket/ref-23s.safetensors"
ls "$models"/hub/models--kyutai--pocket-tts/snapshots/*/languages/english/model.safetensors > /dev/null
test -s "$voice"

kubectl apply -f deploy/k8s/components/pocket-tts/pvc.yaml
# ReadWriteOnce: if the service already holds the volume, run on its node
node="$(kubectl -n $ns get pods -l app.kubernetes.io/name=pocket-tts -o jsonpath='{.items[0].spec.nodeName}' 2>/dev/null || true)"
trap 'kubectl -n $ns delete pod $pod --wait=false > /dev/null' EXIT
kubectl apply -f - <<YAML
apiVersion: v1
kind: Pod
metadata: { name: $pod, namespace: $ns, labels: { app.kubernetes.io/name: $pod } }
spec:
  ${node:+nodeName: $node}
  restartPolicy: Never
  activeDeadlineSeconds: 1800
  automountServiceAccountToken: false
  securityContext: { runAsNonRoot: true, runAsUser: 65532, runAsGroup: 65532, fsGroup: 65532, seccompProfile: { type: RuntimeDefault } }
  containers:
    - name: fill
      image: $image
      command: [sleep, '1800']
      resources: { requests: { cpu: 10m, memory: 32Mi }, limits: { memory: 256Mi } }
      securityContext: { readOnlyRootFilesystem: true, allowPrivilegeEscalation: false, capabilities: { drop: [ALL] } }
      volumeMounts: [{ name: voice, mountPath: /models }]
  volumes: [{ name: voice, persistentVolumeClaim: { claimName: pocket-tts-voice } }]
YAML
kubectl -n $ns wait --for=condition=Ready pod/$pod --timeout=300s

COPYFILE_DISABLE=1 tar -C "$models" --exclude .locks -cf - hub | kubectl -n $ns exec -i $pod -- tar -C /models -xmf -
# tar, not `cat >`: with a newer kubectl than the cluster, plain stdin arrived empty
COPYFILE_DISABLE=1 tar -C "$(dirname "$voice")" -cf - "$(basename "$voice")" | kubectl -n $ns exec -i $pod -- tar -C /models -xmf -
kubectl -n $ns exec $pod -- sh -c "mv /models/$(basename "$voice") /models/owyn.safetensors && chmod 640 /models/owyn.safetensors"

sums() { shasum -a 256 | cut -d' ' -f1; }
test "$(sums < "$voice")" = "$(kubectl -n $ns exec $pod -- cat /models/owyn.safetensors | sums)"
weights="$(cd "$models" && ls hub/models--kyutai--pocket-tts/snapshots/*/languages/english/model.safetensors)"
test "$(sums < "$models/$weights")" = "$(kubectl -n $ns exec $pod -- cat "/models/$weights" | sums)"
kubectl -n $ns exec $pod -- du -sh /models
echo "volume filled and verified"
