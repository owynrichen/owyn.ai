# SPECKIT Specification — Interactive 3D Avatar (Owyn)

Purpose
- Build an interactive, web-based application with a realistic 3D avatar of Owyn that accepts text and audio input and responds with text and audio. The avatar should look like Owyn, speak in his voice, and have mouth movements aligned to audio. The system must allow knowledge/vocabulary growth over time. The UI should be modern and responsive.

Assumptions (please confirm or amend)
- You (the project owner) have the legal right to use Owyn's likeness and voice, or you will obtain explicit consent and necessary recordings/photos.
- We will start with a prototype avatar and synthetic voice if direct voice-cloning assets aren't available; later iterations will add a high-fidelity likeness and voice clone.

Success criteria / acceptance tests
- The web app renders a lifelike 3D avatar on desktop and mobile (progressive fidelity on low-end hardware).
- Text input -> system: returns a coherent textual reply within N seconds (configurable).
- Audio input (user speech) -> STT -> intent/LLM -> TTS (Owyn voice) -> audio output with lip-synced avatar animation.
- Lip-sync alignment: phoneme timing is used to drive visemes/morph targets so mouth movements match the spoken audio (P95 of syllable alignment within 40–80ms).
- Knowledge growth: ingestion pipeline adds documents to vector DB and the avatar uses RAG/retrieval for up-to-date answers.

High-level architecture

- Client (browser):
  - Tech: Next.js (React) or plain React app for SPA, using react-three-fiber + @react-three/drei + three.js for 3D.
  - Responsibilities: render 3D avatar (GLTF/VRM), capture mic/audio, show UI, play audio, perform local lip animations, display transcript and chat history.
  - Real-time channel: WebSocket or WebRTC datachannel for streaming audio/viseme events where low-latency sync is required.

- Server/API:
  - Tech: Node.js (Express or Next.js API routes) or Python (FastAPI) depending on team expertise.
  - Responsibilities: orchestrate LLM calls, TTS, STT (if not done client-side), embeddings generation, vector DB queries, store conversation history, authentication, asset hosting.
  - Optional: GPU-backed workers for self-hosted TTS/LLM inference.

- AI services:
  - STT: OpenAI Whisper (API or self-hosted), or Google Speech-to-Text — used to convert user audio to text.
  - LLM: OpenAI, Anthropic, or self-hosted Llama/LLM via API. Use RAG (retrieval-augmented generation) for knowledge.
  - Embeddings + Vector DB: OpenAI embeddings, HuggingFace / sentence-transformers, and vector DB like Pinecone, Milvus, or Weaviate.
  - TTS / Voice Cloning: Preferred services: ElevenLabs, Replica, Amazon Polly Neural TTS, Azure Neural TTS (supports voice cloning with consent), or open-source VALL-E/RTVC if self-hosted. Choose a TTS that can return phoneme/viseme timing metadata or SSML with timestamps.

Dataflow (user speech example)

1) Client captures microphone audio and streams to server (WebRTC or WebSocket chunking) or records and uploads a short clip.
2) Server performs STT (Whisper or cloud STT) -> transcript.
3) Orchestrator: query vector DB with transcript or conversation context -> retrieve RAG context.
4) LLM receives user text + RAG context + conversation memory -> returns reply text and optionally a structured response (SSML or phoneme list request).
5) Send reply text to TTS with voice-id (Owyn clone). Request phoneme/viseme timings if TTS supports it.
6) Server streams audio back to client and also provides timed viseme/phoneme events (or the client runs a local viseme generator using the phoneme timing info).
7) Client plays audio and animates avatar morph targets/blendshapes according to viseme timings. Subtitle and chat bubble show reply text.

If TTS doesn't return phoneme timing, alternative approaches:
- Use phoneme alignment tools (forced alignment) on the generated audio (e.g., Montreal Forced Aligner) to produce timing data.
- Use a deterministic lip-sync algorithm (Rhubarb Lip Sync, Papagayo) on the audio to output viseme timing.

3D avatar & lip-sync technical notes

- Model format: glTF 2.0 (binary .glb) with morph targets (blendshapes) for mouth/face expressions, or use VRM (a spec on top of glTF for humanoid rigs) for easier tooling with three-vrm.
- Facial animation approach:
  - Blendshapes / morph targets driven by viseme weights over time (preferred for lifelike speech).
  - Secondary animation: eye blinks, micro-expressions timed using conversation semantics (e.g., emphasis, questioning).
- Lip-sync pipeline:
  - Best: TTS returns phonemes + timings. Map phonemes -> visemes (mapping table included below) and animate morph targets.
  - If phonemes unavailable: run a forced-alignment or use Rhubarb (audio -> viseme timings).

Phoneme -> viseme (example mapping)
- /p b m/ -> closed lips
- /f v/ -> upper teeth upper lip
- /t d s z n l/ -> tongue near alveolar ridge (narrow mouth)
- /k g ng/ -> back of mouth
- /aa ae/ -> wide open mouth
(Make a more exhaustive mapping when implementing; test and tune weights per-model.)

Voice cloning & ethics/legal

- Confirm legal rights/consent to clone Owyn's voice. If the user is Owyn, provide signed consent and source audio.
- Required assets for a high-quality clone:
  - Clean voice recordings (many minutes — ideally 20–60+ minutes across varied intonation) in lossless format.
  - Transcripts aligned to recordings (helps supervised cloning).
- Choose provider:
  - Commercial (fast): ElevenLabs, Replica, Azure Neural TTS (custom voice), Amazon Polly Brand Voice.
  - Open-source (self-hosted, more effort): VALL-E / VALL-E X, Coqui TTS, or Mozilla TTS (may need GPUs).
- Security: store raw recordings encrypted; allow the owner to delete voice data and revoke cloned voice.

Knowledge / vocabulary growth

- Ingestion pipeline: documents, web pages, notes, and user-supplied data are embedded and stored in vector DB. Periodically re-index or allow incremental ingestion.
- Retrieval strategy: use RAG with a freshness window (last N documents) and include source citations.
- Memory: store long-term memory vectors + short-term convo window. Implement tools to trim or prioritize memories.

APIs and data contracts

- POST /api/ingest
  - Body: { source_id, type, text, metadata }
  - Response: { status, doc_id }

- POST /api/ask
  - Body: { user_id, text, options:{stream:false|true, voice_id} }
  - Response (non-stream): { reply_text, source_refs, tts_audio_url }
  - Streaming (WebSocket): events: transcript, partial_reply, final_reply, tts_chunk, viseme_event

- POST /api/upload-voice-samples
  - Body: multi-part upload of WAV/FLAC files
  - Response: { status, required_minutes, uploaded_minutes }

- GET /api/voices
  - List available voices including 'owyn' if cloned

- Auth: use JWT + OAuth for user accounts and admin operations (voice training, ingestion).

UI / UX

- Modern UI design: use Next.js + Tailwind CSS or Chakra UI for fast, accessible components.
- 3D viewport: responsive canvas area with camera controls, preset poses, and environment (HDRI lighting, soft shadows).
- Chat panel: transcripts, conversation history, quick prompts, memory toggle, and source citations for answers.
- Recording control: press-and-hold or toggle record, live transcript preview, and microphone level indicator.
- Accessibility: keyboard controls, captions, and aria roles for controls; color contrast and focus states per SPECKIT constitution.

Performance and deployment

- Static hosting for assets (avatar .glb) via CDN (Cloudflare, S3 + CloudFront).
- Use serverless functions or containers for API; allocate GPU workers for TTS/LLM if self-hosted.
- Caching: cache embeddings results for recently ingested docs and common queries; use TTLs.

Security & privacy

- Encryption at rest for voice samples and personal data.
- Audit logs for voice cloning/training events; require explicit owner approval to produce a cloned voice.
- Provide a deletion flow to remove voice assets and revoke the cloned voice.

Milestones & roadmap (recommended incremental plan)

M1 — Prototype (2–4 weeks)
- Minimal React/Next app with a placeholder 3D avatar (.glb from a public source), text chat, and TTS using a generic voice (ElevenLabs demo or browser TTS).
- Integrate Whisper (server-side or API) for STT for audio input.
- Basic lip-sync using Rhubarb or approximate viseme generator.

M2 — Voice & likeness PoC (4–8 weeks)
- Collect or accept voice samples; create a voice clone using a commercial service.
- Produce a higher-fidelity avatar (photogrammetry or artist-created glTF) and rig morph targets for speech.
- Implement phoneme-driven viseme mapping using TTS phoneme timestamps.

M3 — Knowledge growth & RAG (4–6 weeks)
- Ingestion pipeline, vector DB, embeddings, and RAG integration with LLM.
- Conversation memory and authoring tools for adding/updating knowledge.

M4 — Hardening & production (ongoing)
- Monitoring, performance budgets, accessibility audits, security review, and UX polish.
- CI/CD, nightly integration/perf tests, and canary deploys.

Developer notes / sample stack

- Frontend: Next.js, React, TypeScript, react-three-fiber, @react-three/drei, Tailwind CSS
- Backend: Node.js with Fastify/Express or Next.js API routes; Python FastAPI for ML workers (optional)
- Embeddings: OpenAI / sentence-transformers
- Vector DB: Pinecone / Milvus / Weaviate
- STT: Whisper (OpenAI or self-hosted)
- TTS: ElevenLabs / Azure Custom Neural Voice / self-hosted VALL-E variant

Example high-level scaffold commands (Next.js + react-three-fiber)

```bash
npx create-next-app@latest my-owyn-app --typescript
cd my-owyn-app
pnpm add three @react-three/fiber @react-three/drei tailwindcss
# add API endpoints for /api/ask, /api/ingest, etc.
```

Lip-sync implementation details (developer pointers)

- Use morphTargetInfluences on Mesh objects in three.js to drive blendshapes.
- Example (pseudo):

  - Load GLTF with named morph targets: mouth_A, mouth_O, mouth_E, etc.
  - Receive viseme timeline: [{t:0.02, viseme:'AA', weight:0.9}, ...]
  - Interpolate and set morphTargetInfluences at playback time using requestAnimationFrame.

Quality gates & tests

- Unit tests for API endpoints and ingestion code.
- Integration tests for RAG pipeline (mock vector DB and LLM).
- E2E tests for UI flows (record audio -> result), Storybook for UI components.

Risks & mitigations

- Legal risk: cloning a real person's voice requires explicit consent — mitigate by requiring signed consent and secure voice-data storage.
- Latency: streaming STT + LLM + TTS can be slow — mitigate with caching, partial responses (stream text while TTS renders), and progressive playback.
- Cost: use of commercial LLM/TTS/STT APIs can be expensive — provide hybrid self-hosted options if cost-sensitive.

Next steps (practical immediate work I can do now)

1) Confirm consent/rights for Owyn's likeness and voice. If confirmed, provide sample assets (photos, voice recordings). If not, I can build a prototype with a neutral avatar and voice.
2) Choose target stack (Next.js + react-three-fiber recommended). Confirm whether to use commercial APIs (OpenAI, ElevenLabs) or open-source/self-hosted alternatives.
3) If you want, I can scaffold the Next.js app with a placeholder avatar, audio capture UI, a simple /api/ask endpoint that proxies to an LLM, and a basic lip-sync demo using Rhubarb or a simple viseme generator.

Acceptance checklist for M1 prototype

- [ ] React app with 3D canvas shows a placeholder avatar and camera controls.
- [ ] Text chat works end-to-end with a test LLM (echo or small model).
- [ ] Audio capture and upload to STT returns a transcript displayed in UI.
- [ ] TTS playback works and audio is played through the browser.
- [ ] Basic lip-sync maps audio to mouth blendshapes (approximate acceptable).

If you'd like me to scaffold M1 now, tell me: (A) confirm consent/rights or want placeholder assets, and (B) which stack preference (Next.js + TypeScript recommended). I will then create the initial project scaffold and a minimal demo implementing text/audio input + a placeholder avatar and lip-sync demo.
