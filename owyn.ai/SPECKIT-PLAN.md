# SPECKIT Plan — Web app (Vite + TypeScript) + Cloudflare Workers + ElevenLabs + Workers.AI (Whisper)

This document translates the SPECKIT specification into a concrete implementation plan for a web application built with TypeScript and Vite, minimal external libraries, deployed on Cloudflare Workers. STT will use Workers.AI Whisper (Workers.ai API), TTS will use ElevenLabs (your account). The plan is incremental — start with a small M1 prototype and iterate.

High-level goals (recap)
- Lifelike 3D avatar of Owyn in the browser (realistic look later — prototype uses placeholder).
- Text & audio input (audio → STT), text & audio output (TTS via ElevenLabs), lip-sync aligned to audio.
- Deploy on Cloudflare Workers; use Workers.AI for STT/ML where appropriate.
- Keep the frontend minimal: vanilla HTML/CSS + TypeScript; use small, focused libraries only where necessary (three.js for 3D and glTF handling is recommended).

Design choices & rationale
- Frontend framework: Vite + TypeScript for very fast dev-feedback and minimal config.
- 3D: prefer raw WebGL where you need absolute minimum dependencies, but use three.js for GLTF/VRM support and morph-targets (three.js is small relative to the complexity it saves). Using three.js will allow easier rigging, blendshape animation, and cross-device support.
- Audio capture: Web Audio API + MediaRecorder for recording short chunks locally; stream upload via fetch/WebSocket for STT.
- Backend/orchestration: Cloudflare Workers (JS/TS) for HTTP API endpoints and Workers.ai for model inference (Whisper on Workers.ai). Use Workers KV or R2 for storing assets (avatar .glb) and Cloudflare Durable Objects only if you need consistent state or low-latency WebSocket-like sessions.
- TTS: ElevenLabs for the voice clone — call ElevenLabs API from Workers (store key in Workers secrets). ElevenLabs returns audio; we'll play it in the browser via WebAudio/Audio element.

Constraints and trade-offs
- Cloudflare Workers have CPU and execution time limits. Heavy GPU workloads (self-hosted TTS or LLM inference) are not suitable for Workers; prefer cloud APIs or Workers.ai hosted inference.
- Real-time low-latency streaming (bi-directional) is harder in pure Workers — M1 will use short-record-upload response flows. Later we can evaluate WebRTC or an edge + origin combination for true streaming.

Architecture (sequence diagram — textual)

User -> Browser UI: record audio / type text.
Browser -> Worker API (/api/transcribe): upload audio blob.
Worker -> Workers.ai (Whisper model): send audio, receive transcript.
Worker -> Vector DB / memory (optional): query RAG context.
Worker -> LLM (if used) to generate reply text OR simply return a canned/echo reply for prototype.
Worker -> ElevenLabs TTS: request audio (voice: "owyn-custom") with reply text.
Worker -> Browser: return tts audio URL and viseme/phoneme timing metadata if available.
Browser: download/play audio and animate 3D avatar using viseme timing or fallback lip-sync algorithm.

Key components (M1 scope)
- Frontend (Vite + TS):
  - index.html, src/main.tsx (or plain TS entry), components:
    - 3DCanvas: three.js canvas with GLTF loader for placeholder avatar (morph targets present if available)
    - ChatPanel: text input, transcript area, message history
    - AudioControls: record button (press & hold or record/stop), mic indicator
  - Minimal UI library: Tailwind optional but not required — plain CSS or small utility CSS recommended to keep dependencies low.

- Backend (Cloudflare Workers):
  - /api/transcribe (POST audio blob) -> calls Workers.ai Whisper -> returns transcript
  - /api/ask (POST { text }) -> simple LLM proxy or echo; calls ElevenLabs for TTS and returns audio
  - Utilities: secrets for ELEVENLABS_API_KEY, WORKERSAI_KEY, assets URL (avatar .glb)

Dev tooling & commands (M1)
- Install toolchain (dev): Node 18+, pnpm/npm

Example scaffold commands (Vite + TS)

```bash
npx create-vite@latest speckit-owyn -- --template vanilla-ts
cd speckit-owyn
pnpm install   # or npm ci
pnpm add three @types/three --save
# Optional: small GLTF loader helper if needed
```

Cloudflare Workers setup (dev & deploy)

1) Install Wrangler (Cloudflare CLI):

```bash
npm install -g wrangler
wrangler login
```

2) Initialize worker project (module/service-worker style):

```bash
wrangler init speckit-worker --type=javascript
cd speckit-worker
# add routes for /api/* and configure account id in wrangler.toml
```

3) Set secrets:

```bash
wrangler secret put ELEVENLABS_API_KEY
wrangler secret put WORKERS_AI_KEY
```

4) Deploy

```bash
wrangler publish
```

Integration notes — Workers.ai Whisper
- Workers.ai provides hosted model inference at the edge and can be used from Workers. Use the documented API to send audio and get transcripts. This keeps audio processing serverless and near-edge, reducing latency.
- Implementation pattern: Worker HTTP endpoint receives audio blob and forwards to Workers.ai model endpoint using a service account or API key stored in Worker secrets.

Integration notes — ElevenLabs TTS
- Use the ElevenLabs TTS API from Cloudflare Workers (server-side) to request a TTS audio for reply text using your 'owyn' custom voice ID.
- Store the returned audio blob in R2 or stream it back directly to the client.
- ElevenLabs policy: ensure your usage complies with their terms for cloning a voice; keep consent records.

Lip-sync approach (M1 pragmatic path)
- Preferred: request phoneme/word timing data from the TTS provider. If ElevenLabs supports timestamps at word/phoneme level (check current API), use them to drive morph-target animations.
- Fallback 1: If ElevenLabs does not provide phoneme timestamps, run an alignment step in Workers after TTS generation — run a lightweight forced-aligner (if available on Workers.ai) or call an external service that returns phoneme timing for the produced audio.
- Fallback 2: Client-side approximate lip-sync: use a simple audio amplitude -> mouth-open mapping combined with mapping rules for vowels/consonants based on generated text (rough but works for prototypes). Libraries: Rhubarb Lip Sync (native), but it needs server-side processing. For minimal dependencies, implement a small viseme mixer: map vowel characters to open-mouth weights and consonants to closed shapes; combine with short smoothing.

3D avatar format & requirements
- Use glTF 2.0 (.glb) with morph targets (blendshapes) named consistently (e.g., viseme_A, viseme_O, viseme_M, etc.). If you provide a custom avatar, rigging must include those blendshapes.
- Placeholder: use a public glTF with a few face blendshapes for M1.

Security, privacy & consent (must do before voice cloning)
- Add a consent capture flow (signed or checkbox + recorded timestamp) before uploading personal voice samples.
- Encrypt voice files at rest (R2 or external secure storage) and keep access logs.
- Provide a deletion API to purge voice assets and the cloned voice, and record deletion events.

Monitoring & Costs
- Track model usage (Workers.ai costs) and ElevenLabs usage in dashboards; limit per-user usage to control cost.
- Add usage quotas and rate-limiting in Workers.

Milestones (detailed)

M1 — Minimal prototype (2–3 weeks)
- Vite TypeScript app scaffold.
- Minimal three.js canvas with a placeholder GLB avatar and camera controls.
- Audio record/upload UI and /api/transcribe endpoint that calls Workers.ai Whisper and returns text.
- /api/ask that returns an echo reply and calls ElevenLabs to produce TTS audio; audio plays in the browser.
- Simple lip-sync: amplitude-based mouth open + text heuristics (client-side).
- Acceptance:
  - Browser can record and send audio and receive transcript.
  - Browser receives TTS audio and plays it.
  - Avatar mouth moves in approximate sync during playback.

M2 — Voice/likeness PoC & improved lip-sync (4–6 weeks)
- Collect or accept voice samples; create ElevenLabs custom voice and integrate voice-id.
- Improve lip-sync using phoneme timestamps (from TTS or forced alignment service).
- Replace placeholder avatar with higher-quality GLB with proper morph targets.

M3 — Knowledge growth & RAG integration (4–6 weeks)
- Add ingestion pipeline: /api/ingest to add docs to vector store (Pinecone/Milvus/Weaviate or cloud provider).
- Implement RAG in /api/ask to include retrieved context in prompt to LLM.
- Conversation memory and controls for forgetting/summary.

M4 — Polishing & production (ongoing)
- Accessibility improvements, UX polish, integration tests and E2E flows, canary deploys, monitoring dashboards, performance budgets.

Acceptance criteria for first deploy
- M1 acceptance tests pass (record -> transcript -> reply audio -> avatar animates roughly in sync).
- CI: lint, build, unit test for API endpoints.
- Security: keys stored as Worker secrets; consent flow implemented for voice uploads.

Developer tasks (first sprint checklist)
- [ ] Create Vite TypeScript project skeleton and commit.
- [ ] Add three.js and platform code to load a placeholder GLB and render a simple avatar.
- [ ] Implement audio capture UI and client-side recorder.
- [ ] Implement Worker endpoints for /api/transcribe and /api/ask; stub LLM behavior for initial testing.
- [ ] Hook ElevenLabs TTS in /api/ask to produce audio.
- [ ] Implement a simple amplitude-based lip-sync on the client that runs while audio plays.
- [ ] Add CI job to build the frontend and run basic tests (re-use existing `.github/workflows/ci.yml`).

Implementation notes & sample snippets

Client-side audio capture (short snippet idea)

```ts
// media-recorder pseudo
const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
const recorder = new MediaRecorder(stream);
const chunks: Blob[] = [];
recorder.ondataavailable = (e) => chunks.push(e.data);
recorder.onstop = async () => {
  const blob = new Blob(chunks, { type: 'audio/webm' });
  const form = new FormData();
  form.append('audio', blob, 'recording.webm');
  const res = await fetch('/api/transcribe', { method: 'POST', body: form });
  const json = await res.json();
  console.log('transcript', json.text);
};
recorder.start();
```

three.js viseme driving (concept)

```ts
// assuming gltf with mesh and morphTargetDictionary
function applyViseme(gltfMesh, visemeWeights) {
  const dict = gltfMesh.morphTargetDictionary;
  for (const [viseme, weight] of Object.entries(visemeWeights)) {
    const index = dict[viseme];
    if (index !== undefined) gltfMesh.morphTargetInfluences[index] = weight;
  }
}
```

Next steps for me (pick one)
1) I scaffold M1 now: create the Vite TS project, add minimal three.js demo, add Worker endpoints stubs, and push commits. (I can do this in the repo.)
2) You provide consent and voice/photo assets and I can start the voice cloning PoC.
3) I update `.github/workflows/ci.yml` to build & deploy the worker on merge to `main` and add a publish job (wrangler publish).

Questions / decisions needed from you
- Confirm: use ElevenLabs for TTS (you said yes) and Workers.ai Whisper for STT (confirm intended).
- Do you want M1 to use placeholder avatar and synthetic voice, or do you want me to integrate your ElevenLabs voice right away? (Voice cloning usually requires sample uploads and explicit consent.)
- Confirm whether three.js is acceptable for the 3D layer (recommended) or whether you strictly want raw WebGL.

If you confirm, I will scaffold M1 (option 1) and create the initial project structure with the minimal demo. ETA: ~2–4 days to get a comfortable M1 prototype in the repo depending on review cycles.
