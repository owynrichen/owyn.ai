# Agent context

owyn.ai: a public "talk to Owyn" site (later an art installation). A 3D likeness of Owyn listens, answers in his
ElevenLabs voice clone, and lip-syncs. Runs as a container on Owyn's home k3s cluster (Argo CD, Traefik, Cloudflare
tunnel).

Read before doing anything:
1. `bd ready` / `bd prime`: what's open and what's next.
2. `docs/PLAN.md`: architecture and phases. `docs/STATUS.md`: snapshot of where things stand.
3. `docs/DECISIONS.md`: settled choices; don't relitigate without reason.
4. `README.md` (overview and where everything lives), `docs/architecture/README.md` (index of the architecture
   pages) and `docs/art/pipeline.md` (likeness pipeline).

## Architecture rules

- The client depends only on the session protocol (`shared/protocol.ts`), never on a specific model or provider.
- New provider = new adapter behind an existing interface, selected by env config (`server/src/config.ts`).
- The persona is a replaceable Markdown file (`PERSONA_FILE`, the `owyn-persona` ConfigMap in the cluster). Never
  hard-code persona text in code.
- Secrets: SOPS-encrypted in `deploy/k8s/**/secret.enc.yaml` or a gitignored `.env`; never in code, logs or docs.
- Never print the environment (`env`, `printenv`, `export -p`, `set`, `ps e`, `pgrep -l`/`-a`; to find processes use
  plain `pgrep -f`) or a decrypted secret, not even filtered:
  session logs keep it. Run anything that might show one through `npm run -s redact -- <command>`. Beads are published
  with this repo, so describe open security findings there neutrally. Details: `docs/architecture/security.md`, "Agents
  and secrets".

## Documentation is part of "done"

Every change keeps the docs true in the same commit; a change isn't finished until they match the code:
- **Architecture pages:** a change to a system, protocol, data format, pipeline, setting, security boundary, deploy
  manifest or CI job updates the relevant `docs/architecture/` (or `docs/art/`) page, and bumps its `Last reviewed:`
  date. New pages are added to the index in `docs/architecture/README.md`. Validate new or changed Mermaid diagrams
  with `npx -y -p @mermaid-js/mermaid-cli mmdc -i <file> -o <tmp>`.
- **README.md:** update it when the change affects anything it describes: features, how to run or deploy, commands,
  the repo layout, or the list of docs. Keep links pointing at files that exist.
- **Credits:** any new external source (asset, sound, texture, model, service, dataset, library, tool, reference) gets an
  entry in [docs/CREDITS.md](docs/CREDITS.md) in the same commit, with author, link and licence, even if none is required.
- **Settings:** a new or changed setting goes in `src/settings/registry.ts` and `docs/architecture/settings.md` is
  regenerated (`npx tsx scripts/settings-doc.ts`).
- **Decisions and status:** non-obvious choices go in `docs/DECISIONS.md`; phase or direction changes in
  `docs/STATUS.md` and `docs/PLAN.md`.
- Cross-reference instead of duplicating: link to the page that owns a topic rather than copying it.
- Before handing off, check that every doc you touched still links to real paths and doesn't describe removed behaviour.

## Commands

```bash
npm run server:prod # session server on :3000 with the prod settings + secrets in memory (sops)
npm run server      # session server on :3000 with code defaults (no secrets: echo-level only)
npm run dev         # Vite on :5173, proxies /api and /ws to :3000
npm run typecheck
npm run build
```

Quality gates before pushing code: `npm run -s typecheck` and `npm run -s build`.

After pulling, run `npm ci` if `package-lock.json` changed (another agent may have added a dependency). Agents that add
a dependency say so in their report.

## Likeness, photos and the art PC

- Owyn's photos and anything derived from them (textures, scans, .blend files) stay on the NAS share
  (`owyn.ai-assets/`), never in git, unless Owyn approves a specific asset. The exported web `.glb` is the exception
  once he approves it.
- Blender work goes through the `blendermcp` server and the `owyn-*` skills in `.opencode/skills/` (start with
  `owyn-blender-conventions`).
- The art PC's GPU (Blender, ComfyUI) is shared with wiz-war: one job at a time. Run `npm run art:check-pc` first.

## Asking Owyn to review

Any step that needs his judgement adds a bead labelled `review` and a `review.json` on the share, then runs
`npm run review:index` (format: `.opencode/skills/owyn-art-review/SKILL.md`, "Ask Owyn").

## Parallel agents

- Agents that edit code at the same time each work in their own git worktree (OpenCode's worktree tool, or
  `git worktree add ../owyn.ai-<task> -b <task> origin/main`), run `npm ci` there, and use ports away from
  3000/5173 and from each other.
- Docs-only or art-only work may use the main checkout, committing only its own files by path.
- Never `git stash` or reset files in another agent's checkout.

## Choosing a model for subagents

Pick the cheapest model that does the task well, and set it explicitly on every subagent (the default inherits the
coordinator's top-tier model). IDs and prices (USD per million tokens in/out, 2026-12); re-check with the `models` tool:

| Tier | Model ID | In/out | Use for in owyn.ai |
| --- | --- | --- | --- |
| Top | `github-copilot/claude-opus-5.6` | 4 / 20 | Coordinating; likeness/Blender pipeline work (long history, judgement, privacy rules); security, secrets and guardrails; cross-system debugging (latency, races); specs that set direction |
| Mid (default) | `github-copilot/claude-sonnet-5.6` | 2 / 10 | Most build work: client features (camera, attract, settings, wind, lip-sync implementation), server features following existing patterns, tests, evals, docs, CI and deploy manifests |
| Mid alt | `github-copilot/gpt-6.2-sol` | 2 / 10 | Second opinion or review of a Sonnet change |
| Low-mid | `github-copilot/gpt-6.1-terra` | 1 / 5 | Mechanical, well-specified edits: renames, settings-registry entries, doc regeneration, small fixes with a clear repro |
| Cheap | `github-copilot/claude-haiku-5.5` | 0.1 / 0.5 | Read-only exploration, log/CI triage, summaries, bead bookkeeping |

- Escalate to Opus when a task failed twice on a cheaper model, touches security/secrets/guardrails or Owyn's photos
  and scan, or needs judgement across many systems. Have Opus review large Sonnet-built changes before Owyn sees them.
- Never use the cheap tier for guardrails, security config, persona text or public docs about the deployment.
- Research/spec tasks: Sonnet for gathering and drafting; Opus when the spec sets architecture or licence decisions.

## Session completion

This repo opts in to the **team-maintainer** profile below: agents may commit, close beads and push.

1. File beads for remaining work; close finished ones.
2. Run the quality gates if code changed.
3. Update `docs/STATUS.md` if the phase or next steps changed; append to `docs/DECISIONS.md` for non-obvious choices.
4. Push: `git pull --rebase && bd dolt push && git push`, then `git status` must show up to date. For now, pushing
   to `main` directly is fine (no branch ruleset yet).
5. Hand off: summarise changes, checks run, and open beads.

<!-- BEGIN BEADS INTEGRATION v:1 profile:minimal hash:46cd31e7 -->
## Beads Issue Tracker

This project uses **bd (beads)** for issue tracking. Run `bd prime` to see full workflow context and commands.

### Quick Reference

```bash
bd ready              # Find available work
bd show <id>          # View issue details
bd update <id> --claim  # Claim work
bd close <id>         # Complete work
```

### Rules

- Use `bd` for ALL task tracking — do NOT use TodoWrite, TaskCreate, or markdown TODO lists
- Run `bd prime` for detailed command reference and session close protocol
- Use `bd remember` for persistent knowledge — do NOT use MEMORY.md files
<!-- END BEADS INTEGRATION -->
