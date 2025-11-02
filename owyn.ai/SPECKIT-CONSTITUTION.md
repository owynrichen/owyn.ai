# SPECKIT Constitution

Short preface: a concise, actionable constitution you can adopt as project-level standards. Each principle below includes rationale, measurable acceptance criteria, and suggested automated enforcement where practical.

## Contract
- Inputs: code changes (PRs), test results, performance metrics, UI components and specifications.
- Outputs: merge/no-merge decision, CI statuses, regression alerts, performance reports, UX review outcomes.
- Success criteria: PRs pass linters/static analysis, automated tests, accessibility checks, performance budgets, and a human review that verifies UX consistency.
- Error modes: flaky tests, performance regressions, accessibility regressions, inconsistent UX states.

## High-level principles
1. Code is readable, consistent, and maintainable.
2. Tests are required, fast, deterministic, and meaningful.
3. Automation enforces the rules early (pre-merge) and monitors post-merge.
4. UX must be consistent, accessible, and respectful of platform conventions.
5. Performance targets are explicit, measurable, and guarded by CI.

---

## 1 — Code Quality Principles
- Keep code simple: prefer clarity of intent over clever optimizations.
- Follow a single, documented style and idiomatic patterns for each language used.
- Prefer small, focused functions and modules with single responsibility.
- Require meaningful names, short methods, and self-documenting code over comments.
- Use static analysis and type checking (where available) on every change.

### Measurable criteria & enforcement
- Linting and formatter configured and run on every PR (block merge on failures).
- Type-checking is required with zero new type errors.
- Code review checklist items must be present in PR template (complexity, naming, backward-compatibility).
- Maximum cyclomatic complexity per function (e.g., 10) enforced by static tools.

### Suggested automated checks
- Run linter + formatter (pre-commit and CI).
- Run type checker in CI.
- Run complexity/duplication detectors (e.g., sonar, eslint-plugin-complexity).

---

## 2 — Testing Standards

### Test Pyramid
- Unit tests: ~70% of test volume (fast, isolated).
- Integration tests: cover critical flows.
- End-to-end (E2E): cautious, targeted for critical paths (login, checkout, critical UX flows).

### Requirements
- Every new feature or bugfix must include tests that cover behavior and edge cases.
- Tests must be deterministic. Flaky tests block merges until fixed.
- Each PR must include a brief note in the description listing tested scenarios.

### Measurable targets
- Minimum baseline coverage: e.g., 80% on critical modules; project-wide target agreed upon.
- No test coverage reduction allowed on touched files (CI enforces coverage delta ≥ 0).
- Unit test run time per PR kept under a target (e.g., 2 minutes) — split tests or parallelize if needed.

### Test types and scope
- Unit: business logic, validation, utility functions (fast, mock external deps).
- Integration: component interactions, database queries (use test DB or in-memory).
- Contract/API tests: validate public API behavior.
- Smoke/E2E: critical user flows only, run in nightly CI or gated environments.

### Enforcement
- CI fails on test suite failures, coverage regressions, or presence of flakiness markers.
- Flaky test detection: tests marked flaky should be quarantined, tracked, and fixed within a sprint.

---

## 3 — Automated Testing & CI
- Fail fast: run linting, type checks, and unit tests in the PR pipeline (pre-merge).
- Gate merges: require green CI, passing security scans, and at least one approved code review.
- Use separate pipelines:
  - Fast pre-merge checks: linters, type checks, unit tests, basic security.
  - Post-merge/nightly: full integration, E2E, performance, load tests.
- Run sensitive or long-running tests on dedicated runners (avoid slowing PR feedback).

### Automation rules
- PR must not be mergeable until pre-merge checks pass.
- Automatically run regression detection (diff-based test selection) to optimize runtime.
- Auto-create issues for failing nightly regression tests and alert owners.

### Tools & infra suggestions
- CI: GitHub Actions / CircleCI / GitLab CI with caching and parallelization.
- Test runners: pytest, jest, mocha, playwright, Cypress for E2E.
- Test data: deterministic fixtures, factories, seed scripts, and containerized test DBs.

---

## 4 — UX Consistency & Quality

### Principles
- Components must be reusable, documented, and themeable.
- Visual and interaction patterns must match a shared design system.
- All UI changes must include a screenshot (or visual diff) in the PR.
- Accessibility (a11y) is non-negotiable: basic WCAG AA conformance for new screens.

### Measurable acceptance criteria
- New UI components: include documented props/variants and Storybook entries or equivalent.
- Visual regression: no unintended visual diffs in baseline snapshots; changes must be explicitly approved.
- Accessibility checks: automated axe/core checks pass; keyboard navigation and focus order verified for new interactive flows.

### Automation & review
- Integrate visual regression testing (Chromatic, Percy, or Playwright snapshot) in PRs.
- Run automated accessibility checks in CI; require remediation of high-severity issues before merge.
- UX review: for significant screens, require a UX sign-off in PR checklist.

### Consistency rules
- Use design tokens, centralized CSS variables or theme tokens.
- Avoid one-off styles; prefer shared components from the design system.
- Limit per-PR scope for visual changes; large redesigns should be staged and documented.

---

## 5 — Performance Requirements

### Principles
- Define SLAs and SLOs for critical user journeys (e.g., page load, API latency).
- Use measurable budgets and guardrails in CI.
- Optimize for the 95th/99th percentile (P95/P99) rather than averages.

### Measurable targets (examples — adapt to product)
- Backend API: P95 latency < 300ms under normal production load; error rate < 0.1%.
- Frontend: Time to Interactive (TTI) < 2s on representative devices; First Contentful Paint (FCP) < 1s.
- Payload budgets: Keep main bundle < X KB (gzip) and per-route budget specified.

### Testing & enforcement
- Include performance regression checks in CI: base-line comparisons for key endpoints.
- Run load tests for each major release (k6, Gatling, JMeter) and block releases if SLOs violated.
- Add synthetic monitoring (SaaS or in-house) of production endpoints with alerts for SLO breaches.

### Automated performance checks
- Pre-merge: Lighthouse audits for changed pages (fail on regressions beyond threshold).
- Nightly: load and stress tests against staging; automatically file regressions.
- Post-merge: deploy canary with telemetry, evaluate performance before full rollout.

---

## 6 — Ownership, Reviews, and Enforcement
- Every module/component should have a documented owner or team.
- PR checklist (required items):
  - Summary, linked ticket, and testing notes.
  - Lint/type/test results included.
  - Screenshots or Storybook links for UI changes.
  - Accessibility verification and visual diff results if UI changed.
  - Performance implications noted and linked test results if relevant.
- Code reviews must verify readability, tests, UX, accessibility, and performance notes.
- CI enforcement: block merge on failed linters, type errors, unit-test failures, coverage regression, a11y fail, or security scan fail.

---

## 7 — Handling Edge Cases & Flaky Tests
- If a test is flaky, quarantine it (skip + issue created) and notify owners; do not suppress flakiness silently.
- Maintain a quarantine dashboard and require fixes within a sprint.
- For intermittent performance regressions, capture reproducible load scripts and metrics; revert if necessary.

---

## 8 — Incident and Rollback Policies (Performance/UX/Quality regressions)
- If post-deploy telemetry shows SLO breaches or critical UX regressions, trigger the incident procedure:
  - Short-term: Revert the deploy or run fast mitigation.
  - Long-term: Postmortem with root cause, fix plan, and preventive measures.
- All incidents produce a brief postmortem and update the test suite to prevent recurrence.

---

## 9 — Metrics & Dashboards (what to monitor)
- CI health: pass rate, mean CI time, flaky test count.
- Test coverage trends and coverage-by-module.
- Performance: P50/P95/P99 latencies, error rates, throughput.
- UX: visual regression diffs open/closed, accessibility violations.
- Security: open high/critical vulnerabilities from dependency scans.

---

## 10 — Example checklist (PR template snippet)
- [ ] Linting and formatting passed
- [ ] Type checks passed
- [ ] Unit tests passed (list key tests)
- [ ] No coverage regression on changed files
- [ ] Visual diffs reviewed (link)
- [ ] Accessibility checks passed (link)
- [ ] Performance impact noted (link to benchmark or no impact)
- [ ] At least one approving code review

---

## Acceptance Criteria (How to know the constitution is applied)
- CI enforces the majority of rules (lint, types, unit tests, coverage delta, basic a11y).
- No regressions to targeted SLOs are allowed in release builds without documented exceptions.
- UX changes include visual diffs and a11y checks; all major components live in the design system.
- Flaky tests are tracked and reduced over time; quarantine list length trends down.

---

## Next steps & practical automation suggestions
- Add the PR checklist to the repository PR template.
- Add CI jobs:
  - job: lint + typecheck (fast)
  - job: unit tests + coverage (fast)
  - job: visual diff + a11y (for PRs touching UI)
  - job: nightly integration + performance suite
- Add monitoring dashboards and alerting on SLO breaches.
- Implement a quarantine workflow for flaky tests (automatic labeling and issue creation).

---

## Completion summary
- Delivered a compact, enforceable constitution covering code quality, testing, automation, UX consistency, and performance.
- Included measurable criteria, CI enforcement ideas, acceptance criteria, and practical next steps.

If you'd like, I can add this to the repository's PR template and create concrete GitHub Actions job files — I already added a sample CI workflow in `.github/workflows/ci.yml`.
