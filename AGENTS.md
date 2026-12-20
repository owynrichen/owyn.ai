# Agent context

Read these before doing anything:
1. `docs/STATUS.md`: where we are and what's next.
2. `docs/PLAN.md`: architecture and phases.
3. `docs/DECISIONS.md`: settled choices; don't relitigate without reason.

Rules:
- The client depends only on the session protocol (`shared/protocol.ts`), never on a specific model/provider.
- New providers = new adapter behind an existing interface.
- Secrets live in Worker secrets / `.env` (gitignored), never in code.
- At the end of a session: update `docs/STATUS.md`; append to `docs/DECISIONS.md` for any non-obvious choice.

Commands: `npm run dev` (frontend), `node worker/_local_dev_worker.js` (stub API), `npm run build`.
