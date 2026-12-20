# owyn.ai

A public "talk to Owyn" experience: a 3D likeness that listens, answers in Owyn's voice, and lip-syncs. Web first, art installation later.

- Plan & architecture: `docs/PLAN.md`
- Current status / next steps: `docs/STATUS.md`
- Decision log: `docs/DECISIONS.md`

## Local dev

```bash
npm ci
npm run server   # session server on :3000
npm run dev      # frontend on :5173 (proxies /api and /ws)
```
