# owyn.ai

Short reference README for this repository. This project uses the SPECKIT constitution to enforce standards for code quality, testing, UX, and performance. Adjust commands and language-specific steps below to match your project's stack.

## Key docs
- `SPECKIT-CONSTITUTION.md` — Project-level principles and measurable standards for code quality, testing, automation, UX consistency, and performance.
- `CONTRIBUTING.md` — How to contribute, branch/commit guidance, and local checks.
- `.github/PULL_REQUEST_TEMPLATE.md` — PR checklist used when opening pull requests.
- `.github/workflows/ci.yml` — Sample GitHub Actions workflow with lint/typecheck, unit tests, and conditional UI checks.

## Assumptions
This README assumes a Node.js/npm-based project (the sample CI uses `npm` scripts). If your project uses another language or tooling, update the CI and local commands accordingly.

## Common commands
Run lint, typecheck, and tests locally before opening a PR. Example (Node):

```bash
# install deps
npm ci

# run linters
npm run lint

# run type checks (if applicable)
npm run typecheck

# run unit tests
npm test
```

If you have UI changes, run Storybook or your visual test runner locally (if available):

```bash
npm run storybook    # if project uses Storybook
npm run test:visual  # run visual snapshot tests if configured
```

## CI
The repository contains a sample GitHub Actions workflow at `.github/workflows/ci.yml`:
- `lint_typecheck` — runs linting and type checks (fast pre-merge feedback)
- `unit_tests` — runs unit tests and collects coverage
- `ui_checks` — conditional visual & accessibility checks when UI files are changed

Update the workflow to match your actual test/lint script names or add runners for other languages.

## How this ties to SPECKIT
- Use `SPECKIT-CONSTITUTION.md` as the single source of truth for quality gates and measurable acceptance criteria.
- PRs should use the PR template and follow `CONTRIBUTING.md` guidance so CI checks and reviewers can quickly verify compliance.

## Next steps (recommended)
1. Adapt `.github/workflows/ci.yml` to your project's actual scripts and any additional runners.
2. Configure codeowners or team reviewers for critical paths/components.
3. Add monitoring/dashboards for CI health, test flakiness, and performance SLOs mentioned in the constitution.

---

If you'd like, I can update the CI workflow to support Python, Go, or another stack, or wire the sample npm scripts to the actual scripts used in this repo — tell me which language/tooling to target.