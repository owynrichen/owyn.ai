# Deploy

Last reviewed: 2027-01-02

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
file types by default, not `.glb`, `.hdr`, `.wasm`, `.onnx`, `.tflite` or `.task`, so the zone has a Cache Rule for
versioned assets (on since 2026-12-27, checked again 2027-01-01). It is set in the dashboard (Caching > Cache Rules);
nothing in this repo can set it, the cluster's token is for Workers AI only:

- When: `(http.host eq "owyn.ai" and (starts_with(http.request.uri.path, "/assets/") or starts_with(http.request.uri.query, "v=")) and not starts_with(http.request.uri.path, "/api/"))`
- Then: **Eligible for cache**; Edge TTL "Use cache-control header if present, bypass cache if not"; Browser TTL
  "Respect origin"; leave the cache key as it is (it includes the query string).

Check with `curl -sI 'https://owyn.ai/<path>?v=<hash from /asset-manifest.json>'`: `cf-cache-status: HIT` the second time.

## Edge rate limit (Cloudflare)

**On since 2027-01-02**, set by Owyn in the dashboard (owyn-clh.17); nothing in this repo can set it. It stops one address from flooding the home connection and the
single pod with requests; the server's own [limits](security.md#limits-serversrcguardlimitsts-client-ipts) still decide who
may talk and what it costs. The rule fits Cloudflare's Free plan, which allows one rule, matches on the path only, and has
a fixed 10 s window and 10 s block
([availability](https://developers.cloudflare.com/waf/rate-limiting-rules/#availability)).

1. Cloudflare dashboard > `owyn.ai` > Security > Security rules > Create rule > **Rate limiting rules**.
2. Name: `api and ws per address`.
3. Edit expression: `starts_with(http.request.uri.path, "/api/") or http.request.uri.path eq "/ws"`
4. With the same characteristics: **IP**.
5. When rate exceeds: **60** requests per **10 seconds**.
6. Action: **Block**, for **10 seconds**. Not a challenge: `fetch` and WebSocket calls can't show one.
7. Deploy. On a higher plan use the same values.

Why these values:

- **Opening the page costs 3 of the 60**: `/api/config`, `/api/models` and the `/ws` upgrade. So 20 people behind one
  address (a phone carrier, a venue's wifi) can open it in the same 10 s, more than the 12 open pages the server allows one
  address ([why 12](security.md#people-who-share-an-address)).
- **A conversation costs nothing more.** Cloudflare counts a WebSocket once, when it opens, so speech, turns and pictures
  ("what do you see?" goes over the socket) aren't seen here. The server limits those.
- **A problem report** is one request to `/api/reports`; the server allows 5 an hour per visitor.
- **Page files are left out**: one first visit loads many at once, and the cache rule above answers most of them.
- **A visitor who is blocked recovers alone**: the page retries the socket with a growing delay, and a report that fails
  keeps its text. The page runs on its defaults if `/api/config` was refused.

Limits of it: Cloudflare counts per data centre and a few seconds late, and many addresses at once each get their own
60. For that, turn on **Under Attack Mode** (the zone's Overview page) until it stops; it shows every visitor a check
first and can stop the kiosk and the scripts in `scripts/`. Leave **Bot Fight Mode** off for the same reason.

Check after changing it (harmless, costs nothing; blocks your own address for 10 s):
`curl -s -Z --parallel-max 20 -o /dev/null -w '%{http_code}\n' 'https://owyn.ai/api/health?n=[1-90]' | sort | uniq -c`
shows some 429s (17 of 90 on 2027-01-02); after 15 s the page opens and talks as usual. Blocks are listed under Security > Analytics.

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

"What do you see?" ([vision-spec.md](vision-spec.md)) is **on** in prod: `VISION: 'on'` in the overlay, and the page's `vision` setting is on by default. The kiosk never has it.

**Turning it off:** set `VISION` to `'off'` in `deploy/k8s/overlays/prod/kustomization.yaml` and push. When Argo CD has synced (`kubectl -n owyn-ai get cm owyn-ai-env -o jsonpath='{.data.VISION}'` says `off`), restart the pod,
because a changed ConfigMap alone doesn't: `kubectl -n owyn-ai rollout restart deploy/owyn-ai`. No image is needed: the button and the texts about pictures go with it, on the next page load. On again is the same with `'on'`.

**Checking it** after a promote that changes this: `curl -s https://owyn.ai/api/config` has `"vision":true`, and the pod's log says `vision: workers-ai @cf/deepseek-ai/...`. Then, on the site, ask "what do you see?", try cancel and send, and
read "Your data". One request with a picture that shows nobody real: `EVAL_ORIGIN=https://owyn.ai npx tsx scripts/eval-guardrails.ts wss://owyn.ai/ws --vision --only '^see-two$'` (one of the day's 100).

**Watch** the "Pictures" panels in Grafana: `no_detector` (phones too slow), `failed`, `check_failed`, the daily count.

**Limits** (there too): 3 pictures a conversation, 20 s apart, 10 an hour per address, 100 a day, none past the soft spend cap. At most about $0.03 a day for looking and $1 for the spoken
answers. Turnstile isn't needed first ([why](security.md#pictures-serversrcvision)).

## Installation kiosk

The installation screen is a separate box running Chromium in kiosk mode against this deployment (or a local
server): no cluster changes, no inbound ports. See [kiosk.md](kiosk.md) and `kiosk/README.md`.
