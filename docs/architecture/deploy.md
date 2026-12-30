# Deploy

Last reviewed: 2026-12-30

owyn.ai runs as one container (its only state is the spend-cap file) on Owyn's home k3s cluster, deployed by Argo CD from this repo (GitOps).
The setup mirrors wiz-war's (`../wiz-war/docs/architecture/deploy-selfhosted.md`), without staging or backups.

## Topology

```mermaid
flowchart LR
  B[Browser] -->|HTTPS + WSS| CF[Cloudflare edge<br/>TLS ends here]
  CF -->|tunnel| CFD[cloudflared host]
  CFD -->|HTTP node IP:80<br/>Host: owyn.ai| T[Traefik<br/>kube-system, web entrypoint]
  T -->|:3000 /, /api, /ws| P[owyn-ai pod<br/>namespace owyn-ai]
  P -->|HTTPS 443| EL[ElevenLabs TTS]
  P -->|HTTPS 443| WAI[Cloudflare Workers AI<br/>STT + LLM]
  P -->|HTTP :8080<br/>ClusterIP, in-cluster| S[searxng pod<br/>namespace searxng]
  S -->|HTTPS 443 / HTTP 80| SE[public search engines<br/>DuckDuckGo, Bing, Brave, Mojeek, Wikipedia]
```

The NetworkPolicy (`deploy/k8s/components/home/networkpolicy.yaml`) denies everything else: ingress only from
Traefik on 3000, egress only to kube-dns, the SearXNG pod on 8080 and public (non-private) addresses on 443. A future LAN LLM (the
art PC) needs its own egress rule there.

### SearXNG (`deploy/k8s/searxng`)

The free search backend for `web_search`/`news` (`SEARCH_PROVIDER=searxng`, [tools.md](tools.md#searxng)). Its own
namespace `searxng` (restricted Pod Security, Prune/Delete=false), Argo CD Application `searxng-prod` in the
`owyn-ai` project (whose destinations include `searxng`). `base/`: Deployment (official `searxng/searxng` image,
pinned by version and digest in `overlays/prod`; uid 977, read-only root, emptyDir cache and /tmp, probes on
`/healthz`, 100m/128Mi requests, 500m/512Mi limits), ClusterIP Service `searxng:8080` (no Ingress), `settings.yml`
as a generated ConfigMap (a change rolls the pod), and NetworkPolicies: default-deny, ingress only from owyn-ai's pod
on 8080, egress only to kube-dns and public addresses on 443/80. `overlays/prod/secret.enc.yaml` (KSOPS) holds
`SEARXNG_SECRET` (server.secret_key, random; regenerate with `openssl rand -hex 32` and `sops -e`). No limiter and no
Valkey: the only client is owyn.ai, which rate-limits itself. Bump the image by editing tag and digest together.

Check after a sync: `kubectl -n searxng get pods`, then from the app's pod
`kubectl -n owyn-ai exec deploy/owyn-ai -- node -e "fetch('http://searxng.searxng.svc:8080/search?q=test&format=json').then(r=>r.json()).then(j=>console.log(j.results.length, j.unresponsive_engines))"`
and `http://localhost:8080/stats` through `kubectl -n searxng port-forward svc/searxng 8080` for per-engine errors.

### Pocket TTS (`deploy/k8s/components/pocket-tts`)

The fallback voice, in Owyn's cloned voice: a component of the prod overlay. Its image (`deploy/pocket-tts/Dockerfile`)
is built, scanned and signed by CI's `image-tts` job on every push to `main`; the overlay pins it by tag and digest
(the promote workflow doesn't). Its volume `pocket-tts-voice` is filled by hand with `tools/voice/fill-volume.sh`
([tts.md](tts.md#the-cluster-volume)); do that before or right after the first sync, or the pod crash-loops.

## Monitoring

The cluster's kube-prometheus-stack (Helm release `prometheus-stack` in `default`, not managed from this repo) scrapes
`/metrics` through the ServiceMonitor, so counters survive deploys in Prometheus even though the pod's restart
(series and alerts: [security.md](security.md#controls)). The **owyn.ai** Grafana dashboard
(`deploy/k8s/dashboards/owyn-ai.json`: turns, latency by stage and model, LLM fallbacks, errors, spend, and pictures: requests, reasons for none, time, spend) is a ConfigMap
in `default`, where that Grafana's sidecar looks. Edit the JSON and push; the UI copy is read-only.

Check the scrape:
`kubectl -n default exec prometheus-prometheus-stack-kube-prom-prometheus-0 -c prometheus -- wget -qO- 'http://127.0.0.1:9090/api/v1/query?query=up{namespace="owyn-ai"}'`.

## Image

`Dockerfile`: multi-stage on `node:26-bookworm-slim`. The build stage runs `npm ci` and `npm run build` (Vite ->
`dist/`), then prunes dev dependencies. The runtime stage has no npm/npx/corepack, runs as `node` (uid 1000) with
`node_modules/.bin/tsx server/src/main.ts`, serves `dist/` and `/api/health` on `PORT` 3000, and works with a
read-only root filesystem (only `/tmp` is written, an emptyDir in the cluster).

CI (`.github/workflows/ci.yml`): `check` (typecheck + unit tests with [coverage](testing.md#coverage) + build) and `realism` (the committed head in clay against
stored numbers, [CI smoke](../art/realism-loop.md#ci-smoke)) and `browser` ([browser smoke tests](testing.md#browser-smoke-tests))
run on PRs and pushes; on pushes to `main`, once all pass, `image` pushes
`ghcr.io/owynrichen/owyn.ai:<short sha>` and `:main` (linux/amd64, provenance + SBOM) with `GITHUB_TOKEN`, after a Trivy
scan of the built image passes, then signs the pushed digest with cosign
([security.md](security.md#supply-chain-githubworkflows)). `security.yml` scans for secrets and vulnerable packages
([security.md](security.md#supply-chain-githubworkflows)). The
package must be public so the cluster pulls it without `imagePullSecrets`.

## Edge caching (Cloudflare)

The origin sets the cache headers ([client.md, "Asset caching"](client.md#asset-caching)). Cloudflare caches only some
file types by default, not `.glb`, `.hdr`, `.wasm`, `.onnx`, `.tflite` or `.task`, so those come from home on every
first visit until the zone has a Cache Rule (dashboard: Caching > Cache Rules; nothing in this repo can set it, the
cluster's token is for Workers AI only):

- When: `(http.host eq "owyn.ai" and (starts_with(http.request.uri.path, "/assets/") or starts_with(http.request.uri.query, "v=")) and not starts_with(http.request.uri.path, "/api/"))`
- Then: **Eligible for cache**; Edge TTL "Use cache-control header if present, bypass cache if not"; Browser TTL
  "Respect origin"; leave the cache key as it is (it includes the query string).

Check with `curl -sI 'https://owyn.ai/<path>?v=<hash from /asset-manifest.json>'`: `cf-cache-status: HIT` the second time.

## GitOps flow

1. Push to `main` -> CI publishes the image.
2. Actions -> **promote** -> Run workflow (tag = short sha; empty = main HEAD). After verifying that CI signed the digest,
   `scripts/promote-image.py` updates only the app image's tag (always quoted: an all-digit short sha would be a YAML number) and digest in the prod kustomization, preserving all other
   bytes. It rejects unexpected image layouts rather than rewriting the YAML; tests check repeated edits are idempotent.
   The workflow commits `deploy: owyn-ai <tag>` to `main` with `GITHUB_TOKEN`. Images built before signing was added
   can't be promoted; roll back to one by reverting its deploy commit. If `main` ever gets a branch ruleset, switch to a
   deploy key that can bypass it (as wiz-war does).
3. Argo CD (`owyn-ai-prod`, auto-sync with prune + self-heal) rolls the Deployment. Rollback = revert the deploy
   commit.

Manifests: `deploy/k8s/base` (namespace with restricted Pod Security, `owyn-ai-env` ConfigMap, Deployment with the
`Recreate` strategy, the 256 Mi `owyn-ai-data` PVC for the spend counters, Service, Ingress), `components/home`
(Traefik, NetworkPolicy, and `monitoring.yaml`: ServiceMonitor, PrometheusRule and ntfy AlertmanagerConfig for the
cluster's kube-prometheus-stack), `dashboards/` (the Grafana dashboard, below), `overlays/prod` (host, env, image tag, persona, secrets),
`searxng/` (the search backend, above), `argocd` (AppProjects `owyn-ai` and `owyn-ai-root`, Applications
`owyn-ai-prod` and `searxng-prod`, and the dashboard's own project and Application; a new resource kind must be added to `project.yaml` before a manifest uses it; `root.yaml` is the app-of-apps,
applied once by hand). The repo is public, so Argo CD needs no repo credentials.

Render locally: `kubectl kustomize deploy/k8s/base`; the prod overlay needs
`kustomize build --enable-alpha-plugins --enable-exec deploy/k8s/overlays/prod` with `ksops` on PATH and the age key.

## Secrets

Secret `owyn-ai-secrets` (`deploy/k8s/overlays/prod/secret.enc.yaml`, SOPS + age, decrypted by KSOPS in Argo CD's
repo-server): `ELEVENLABS_API_KEY`, `CF_API_TOKEN`, `LLM_API_KEY`, and optional keys whose features stay off while
absent: `PROMETHEUS_METRICS_TOKEN` (set), `TURNSTILE_SECRET`, `NTFY_WEBHOOK_URL` ([security.md](security.md)),
`GITHUB_ISSUES_TOKEN` and `BUG_REPORTS_OPERATOR_TOKEN` ([problem-reports.md](problem-reports.md#turning-it-on)). Changing one:
[rotating a key](security.md#rotating-a-key). `.sops.yaml` uses the same age key as wiz-war;
Argo CD's KSOPS install and the `argocd/sops-age` key are cluster-wide (in the `argocd` namespace), so nothing more
is needed in Argo CD.

Non-secret config is in the `owyn-ai-env` ConfigMap: `ALLOWED_ORIGINS`, `PERSONA_FILE`, `CF_ACCOUNT_ID`,
`LLM_BASE_URL` (Workers AI OpenAI-compatible endpoint
`https://api.cloudflare.com/client/v4/accounts/<CF_ACCOUNT_ID>/ai/v1`), `LLM_MODEL`
(`@cf/google/gemma-4-26b-a4b-it` as a starting choice), `LLM_EXTRA_BODY` (turns Gemma's thinking off), STT/TTS
providers and `ELEVENLABS_VOICE_ID`. Optional knobs with code defaults (`server/src/config.ts`): `ELEVENLABS_MODEL`
(`eleven_flash_v2_5`), `TTS_SAMPLE_RATE` (24000), `LLM_MAX_TOKENS`, `MAX_REPLY_CHARS`, `HISTORY_TURNS`,
`TURNS_PER_MINUTE`, and for voice `STT_LANGUAGE` (`en`), `MAX_UTTERANCE_SECONDS` (15), `STT_SECONDS_PER_SESSION`
(300), `UI_REVEAL_PHRASES` / `UI_HIDE_PHRASES` (comma-separated voice commands). The public-site guards (spend cap, limits, Turnstile site key, trusted proxy, moderation) are
in the ConfigMap too and described in [security.md](security.md). How the engines use them: `docs/architecture/session-protocol.md`.

Local run with the real services and exactly the prod settings, without writing the secrets to disk:

```bash
npm run server:prod                  # port 3000 (watch mode); PORT=3100 npm run server:prod for another port
SPEND_SOFT_CAP_FRACTION=0 npm run server:prod   # text only: no paid speech, for evals
npm run dev                          # Vite on :5173, proxies /api and /ws
```

`scripts/server-prod.sh` decrypts `secret.enc.yaml` into the process environment only and masks secrets in the output, and `scripts/prod-env.ts`
rebuilds every non-secret value from the base ConfigMap plus the prod overlay's patches (STT, moderation, tools,
latency knobs...), with local tweaks: the persona from the overlay file, no spend file, localhost origins, a higher
hourly turn cap, problem reports off. `VISION*` variables set by you win: `VISION=on npm run server:prod`. Hand-copying a few values (the old way) silently drifts from prod: e.g. a missing CF_ACCOUNT_ID
breaks speech-to-text.

## Persona

`deploy/k8s/overlays/prod/persona.md` becomes the `owyn-persona` ConfigMap (configMapGenerator), mounted read-only
at `/config/persona.md` (`PERSONA_FILE`). Edit it and push: no image rebuild. The server re-reads the file per
session; the generator's name hash changes, so the Deployment rolls too. HTML comments in it (`<!-- source: ... -->`) are for
editors and are left out of the prompt.

`scene-notes.md` beside it, in the same ConfigMap, holds the lines for each outfit and room
([session protocol](session-protocol.md#outfit-and-scene)) and how to mark a joke for the clown horn. Same rule: edit and push.

## First deploy checklist (by hand, in order)

Done for owyn.ai; kept for rebuilding the deployment from scratch.

1. Cloudflare: create an API token with **Account > Workers AI** permission for the account; note the account id.
2. Replace `REPLACE_WITH_CF_ACCOUNT_ID` (twice) in `deploy/k8s/overlays/prod/kustomization.yaml`.
3. Fill a copy of `deploy/k8s/overlays/prod/secret.example.yaml` (ElevenLabs key; the Cloudflare token as both
   `CF_API_TOKEN` and `LLM_API_KEY`), then from the repo root
   `sops -e <filled copy> > deploy/k8s/overlays/prod/secret.enc.yaml` (the rule in `.sops.yaml` matches the output
   path; easiest is to edit `secret.example.yaml` in place, encrypt, then `git checkout` it). Never commit plaintext.
   Argo CD can't sync until `secret.enc.yaml` exists.
4. Commit and push; wait for CI's `image` job.
5. GitHub -> Packages -> `owyn.ai` -> Package settings -> Change visibility -> **Public** (GHCR packages start
   private).
6. Run the **promote** workflow (empty tag).
7. `kubectl -n argocd apply -f deploy/k8s/argocd/project-root.yaml -f deploy/k8s/argocd/root.yaml` (the root
   Application lives in the `owyn-ai-root` project, so that project must exist first; after this, the root app manages it).
8. cloudflared host: add the public hostname `owyn.ai` -> `http://<node IP>:80` with `httpHostHeader: owyn.ai`, and
   the DNS record for `owyn.ai` (CNAME to the tunnel, proxied).
9. Check: `kubectl -n owyn-ai get pods`, then `https://owyn.ai/api/health`.

## Turning vision on

"What do you see?" ([vision-spec.md](vision-spec.md)) is **off**. Everything it needs is on `main`: the texts, the dashboard panels and alerts, and its settings
in the prod overlay with `VISION: 'off'`. The switch is one commit on the branch **`vision-on`**: `VISION: 'on'`, the page's `vision` setting on by default, and the docs
that say it is off. Don't merge it before all of these are true:

- `owyn-5v7.49` (smaller covers) is on `main` (done 2026-12-30), and Owyn finds [88% of groups counted right](vision-spec.md#results-with-less-covered) enough (`owyn-osf`).
- `owyn-5v7.38` (a real iPhone: covering works, under 2 s, no reload) is closed.
- Owyn has approved the texts (the review bead named on `owyn-5v7.21`), and any change he asked for is on `main`.
- Cloudflare's [data-usage page](https://developers.cloudflare.com/workers-ai/platform/data-usage/) still says that it doesn't keep or train on requests; "Your data" repeats that.

Then, in this order:

1. **Promote `main` first**, still off ([GitOps flow](#gitops-flow), steps 1 and 2), so that the image with the texts and smaller covers is live before anything can be sent.
   Check: `curl -s https://owyn.ai/api/config` has no `vision`.
2. **Rebase and check the switch:** `git fetch && git switch vision-on && git rebase origin/main`, then `npm run -s typecheck`, `npm run -s build`, `npm run -s test:coverage` and
   `npm run -s test:browser`. Try it: `npm run server:prod` and `npm run dev`, ask "what do you see?".
3. **Push it to `main`:** `git push origin vision-on:main`. When Argo CD has synced (`kubectl -n owyn-ai get cm owyn-ai-env -o jsonpath='{.data.VISION}'` says `on`), restart the pod, because a changed
   ConfigMap alone doesn't: `kubectl -n owyn-ai rollout restart deploy/owyn-ai`. The page that is live still has its setting off, so visitors see no change, and `https://owyn.ai/?vision=1` is the last test on the real site: phone and laptop, one and two people, cancel, send, "Your data".
   The pod's log says `vision: workers-ai @cf/deepseek-ai/...`, and `/api/config` has `"vision":true`.
4. **Promote again.** Now it is on for everyone, except the kiosk.
5. **Watch** the "Pictures" panels in Grafana for a day: `no_detector` (phones too slow), `failed`, `check_failed`, the daily count.

**Turning it off:** set `VISION` to `'off'` in `deploy/k8s/overlays/prod/kustomization.yaml` and push, wait for the sync and restart the pod as in step 3. No image is needed: the button and the texts about pictures go
with it, on the next page load. An open page's requests are answered as ordinary questions once the pod has restarted.

**Limits** (there too): 3 pictures a conversation, 20 s apart, 10 an hour per address, 100 a day, none past the soft spend cap. At most about $0.03 a day for looking and $1 for the spoken
answers. Turnstile isn't needed first ([why](security.md#pictures-serversrcvision)).

## Installation kiosk

The installation screen is a separate box running Chromium in kiosk mode against this deployment (or a local
server): no cluster changes, no inbound ports. See [kiosk.md](kiosk.md) and `kiosk/README.md`.
