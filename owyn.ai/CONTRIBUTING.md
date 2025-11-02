# Contributing

Thank you for contributing! This file contains a short guide to get your changes reviewed and merged quickly. For full standards and measurable rules, see `SPECKIT-CONSTITUTION.md` in the repository root.

1) Read the constitution and PR checklist
- Start by reading `SPECKIT-CONSTITUTION.md` to understand the project's expectations for code quality, testing, UX, and performance.
- Use the PR template (`.github/PULL_REQUEST_TEMPLATE.md`) when opening a PR; it ensures required checks and notes are present.

2) Branching and commit messages
- Create a topic branch from `main` with a clear name: `feature/<short-description>`, `fix/<short-description>`, or `chore/<short-description>`.
- Write concise commit messages. Use present tense and include ticket/reference when available.

3) Local checks (run before opening a PR)
- Run the project's formatter and linter. Example (Node.js):

```bash
npm ci
npm run lint
npm run format:check   # if present
```

- Run unit tests locally and keep tests fast and deterministic:

```bash
npm test
```

- If your change touches UI, run Storybook / visual snapshot tests locally if available.

4) Tests and PR requirements
- Every feature or bugfix should include tests covering behavior and edge cases.
- Make sure CI passes: lint, typecheck, unit tests, and any visual/a11y checks for UI changes.
- In the PR body: summarize changes, link the issue/ticket, list test steps, and include screenshots or Storybook links for UI changes.

5) Accessibility & UX
- Follow the accessibility guidance in `SPECKIT-CONSTITUTION.md`. Run automated a11y checks and include a note in the PR if manual checks were performed.

6) Performance considerations
- Note any performance implications in the PR. If you change network or bundle-critical code, include benchmark or Lighthouse results.

7) Flaky tests and failures
- Do not ignore flakiness. If a test flaps, quarantine it (mark, open an issue) and notify maintainers.

8) Getting help and reviews
- Request at least one reviewer. For UI/UX changes, request a UX reviewer as well.
- If you're unsure about an approach, open a draft PR or discuss on the linked ticket before implementing.

9) After merge
- Monitor CI and the relevant dashboards (coverage, performance, visual diffs) for any regressions.

Thanks — your contributions keep the project healthy. If any process is unclear, open an issue titled "Docs: clarify contributing flow".
