# owyn.ai

A public "talk to Owyn" experience: a 3D likeness that listens, answers in Owyn's voice, and lip-syncs. Web first, art installation later.

- Plan & architecture: `docs/PLAN.md`
- Current status / next steps: `docs/STATUS.md`
- Decision log: `docs/DECISIONS.md`

## Local dev

```bash
npm ci
node worker/_local_dev_worker.js   # stub API on :8787
npm run dev                        # frontend on :5173
```
