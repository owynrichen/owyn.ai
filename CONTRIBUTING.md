# Contributing

`AGENTS.md` has the working rules (architecture rules, worktrees, privacy, hand-off); they apply to people too.

1. Find or file a task in beads (`bd ready`, see `.beads/README.md`).
2. Work on a topic branch or git worktree from `main`; `npm ci`.
3. Add tests for behaviour you change, and update the docs in the same commit.
4. Before pushing: `npm run -s typecheck`, `npm test`, `npm run -s build`. CI runs the same.
5. Never commit secrets, or Owyn's photos, scan or anything derived from them.

Contributions are under [Apache-2.0](LICENSE) (section 5); what is excluded from it is listed in [NOTICE](NOTICE).

`SPECKIT-CONSTITUTION.md` describes aspirational standards; the project has no linter, formatter or visual tests yet.
