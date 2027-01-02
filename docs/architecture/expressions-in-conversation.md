# Expressions in conversation

Last reviewed: 2027-01-01

When and how his face should react while listening, thinking and talking. Section 1 describes what runs today; the rest
was approved by Owyn (2027-01-01, owyn-ekh) and phase 1 is being built (owyn-xpe.1-4); section 1 is what ran before it. Related:
[client.md](client.md#expressions) (the library and its triggers), [lipsync-spec.md](lipsync-spec.md#8-expression-library-for-later-phases)
(his measured expressions), [session-protocol.md](session-protocol.md#visitor-mood-and-tone) (mood).

## 1. Before phase 1

| Source | Trigger | What the face does | Timing, strength |
| --- | --- | --- | --- |
| State face (`life.ts`) | `intro`, `idle` | slight smile | 0.08, 0.12 |
| State face | `hearing` | brows up, eyes a little wider, slight smile, lean and tilt | brows 0.1-0.18, smile 0.1 |
| State face | `thinking` | furrow, pressed lips, squint; nod with brow flash or inhale; look up and aside, then "considering" after 2.5 s | [sub-phases](client.md#thinking-sub-phases); fades ~120 ms |
| State face | `speaking` | slight smile, inner brows | 0.1, 0.05 |
| Emphasis (`prosody.ts`) | stressed vowels of content words; first word after a short pause | brow pulse, small nod; full brow raise | pulse at most every 0.7 s, nod every 1.8 s, raise up to ~0.68 for 0.45 s |
| Lip-sync (`lipsync.ts`) | pauses of 0.8-3 s inside a reply | lips press or purse | [lip-sync](client.md#lip-sync) |
| Library (`ExpressionDirector`) | cue word in a reply sentence | warm, amused, grin, proud, sheepish, disagree, nostalgic, considering, surprised, agree, concerned | 75 %, at most 2 a reply, 9 s apart, placed at 15 characters a second |
| Library | considering phase; visitor talked 3.5 s | considering or thinking (50 %), concerned if sad; listener brows (35 %) | level x 0.7 |
| Library | `mood` upbeat as the reply starts; idle 25-55 s | warm; polite or interested | 0.8; 0.6 |
| Attract (`life.greet`) | greeting, nudge | smile, brow flash, nod, tilt | 2-2.6 s, smile 0.45 |
| Voice command "face" | "smile", "make a face" | grin, surprised | the recipe's level |
| [Mirror mode](client.md#mirror-mode) | on | copies the visitor | per-key limits |
| [Drunk mode](client.md#drunk-mode) | on | heavy lids, slow blinks, sway (no change of expressions) | |
| Gaze, blinks, saccades | always, camera, pointer | eyes and head | |
| Debug | `?expr=`, panel, Owyn presets | anything | manual only |

Mixing with speech (`mouth.ts`): brows, eyes and cheeks stay. The expression's mouth gives way to speech; only
`mouthSmile*`, `mouthFrown*`, `mouthDimple*` and `mouthStretch*` stay, at two thirds, and nothing of the mouth stays on
p/b/m, f/v or ch/sh. The server sends no expression or per-sentence tag: only `mood` (about the visitor) and
`turn.end.joke` (only when the client asks for joke marks, which it does only while the clown horn is on).

### Gaps found while reading

- **Concern rarely shows.** It is played only when thinking passes 2.5 s, but the reply usually starts sooner
  (p50 about 2 s, [client.md](client.md#fillers)). A visitor with sad news mostly gets the ordinary face.
- **The baseline smile never goes away**: idle, hearing and speaking keep 0.1-0.12 whatever is being said, including
  after distressed words.
- **Emphasis, attract and fillers ignore mood**: full brow raises on serious answers.
- **A smirk would vanish while he talks**: `mouthSmirk*` is not in the keys that stay through speech. The library uses
  none of the 13 expression keys of b16+ ([pipeline](../art/pipeline.md#head-owyn-b16-expression-keys-from-his-own-depth-2026-12-30)).
- **Listening is almost still**: one possible brow raise per utterance, no nod while the visitor talks.
- **Cue timing is a guess** (characters per second), and a cue is only as good as a short English word list.

## 2. What we know

### 2.1 Research

Facts and numbers only; no text, figures or data reused. Licences are the publication's.

| Finding | Used for | Source, licence |
| --- | --- | --- |
| Listeners give generic responses (nods, "mhm") and specific ones that fit the content (wince, exclaim); distracted listeners give fewer, especially specific ones, and speakers tell their story worse | two listening layers | [Bavelas, Coates and Johnson 2000](https://doi.org/10.1037/0022-3514.79.6.941), © APA |
| A stretch of low pitch (110 ms or more) in English and Japanese invites a backchannel about 0.7 s later, at least 0.8 s after the last one | timing of listening nods | [Ward and Tsukahara 2000](https://cs.utep.edu/nigel/papers/ward-tsuka-jprag.pdf), © Elsevier |
| Brows, pressed lips and smiles serve as listener feedback and mark the speaker's syntax and stance | which actions to use | [Chovil 1991](https://www.justinecassell.com/discourse/pdfs/chovil91.pdf), © Taylor & Francis |
| Brow raises come with pitch accents, starting about 60 ms before, and more at the start of a new topic than on queries | raise placement | [Flecha-García 2010](https://doi.org/10.1016/j.specom.2009.12.003), © Elsevier |
| Brow frowns mark information questions; frowns help people tell a question from a statement, raises speed them up | question brows | [Nota and others 2023, PLOS ONE](https://doi.org/10.1371/journal.pone.0288104), [Sci Rep](https://doi.org/10.1038/s41598-023-48586-4), CC BY 4.0; see also [Brain Sci 2021](https://doi.org/10.3390/brainsci11081017), CC BY 4.0 |
| Speakers tend to look away as they start and back at the end of the turn | turn-taking gaze | [Kendon 1967](https://doi.org/10.1016/0001-6918(67)90005-4), © Elsevier |
| Listeners' long blinks are read as "understood, go on" and shorten the speaker's answer | no long blinks mid-question | [Hömke, Holler and Levinson 2018](https://doi.org/10.1371/journal.pone.0208030), CC BY 4.0 |
| Smiles with longer onset and release look more genuine; long holds look less so | smile envelopes | [Krumhuber and Kappas 2005](https://doi.org/10.1007/s10919-004-0887-x), © Springer |
| Backchannels differ by culture: talking English together, Japanese listeners nodded and laughed more than Americans | restraint, no one "right" rate | [Cutrone 2014](https://doi.org/10.1515/ip-2014-0004), © De Gruyter |

### 2.2 Owyn himself

From aggregates already measured (MediaPipe, [lipsync-spec 5](lipsync-spec.md#5-owyns-reference-recording-ground-truth)); no
new processing. The reading is 52.7 s with his eyes on a script, so it is **not conversation**.

| Measure (reading) | Value |
| --- | --- |
| Full brow raises | 7, about 8 a minute, 0.3-0.8 s each |
| Frames with brows raised over half | 10 % |
| Brow lift at stressed vowels / at any time | 1.5 / 1.2 mm: single stresses barely move them |
| Head pitch swing at stressed vowels / any time | 1.85 / 1.52 degrees |
| Head spread (SD): turn, nod, tilt | 4.8, 2.3, 1.4 degrees; resting tilt 4.6 |
| Smile weights, 95th percentile (left, right) | 0.09, 0.13: he reads almost without smiling; peak 0.8 |

His posed expressions give shapes and timing, not how often ([lipsync-spec 8.1](lipsync-spec.md#81-owyns-own-expressions-measured)):
big smiles (0.8-0.9), lips pressed or rolled for almost everything that isn't a smile, brows for "I'm listening", a
right smirk stronger than the left ([mirror-capture presets](../art/mirror-capture.md#debug-presets-from-the-take)).
What is missing is a recording of him in a real conversation (question 1).

## 3. The model

Every turn gets a **register** that limits everything else:

| Register | From | Allowed |
| --- | --- | --- |
| light | upbeat mood, a joke, laughter in the visitor's words | everything |
| neutral | default | no grin unless cued |
| serious | frustrated, hostile, serious topic | no smiles or smirk (baseline smile 0), raises at half, small nods |
| grave | sad, distressed, refusal or support line | still face, soft concern (inner brows), steady eye contact, slow single nods; no raises |

The register can only go down within a turn, and the turn after a grave one stays at most neutral.

### 3.1 By state

| Moment | Behaviour (proposal) | Timing and strength |
| --- | --- | --- |
| Listening: continuers | small nod, sometimes with a long-ish blink, at the visitor's pauses | after 2 s of speech, at least 4 s apart, 2-3 degrees; not on every pause |
| Listening: attentive | micro-smile in light; head tilt and lean as now | smile up to 0.15 |
| Listening: specific | question coming (wh-word in the partial text): slight draw of the brows. Joke or laugh: smile starting to grow. Sad news: concern **while they are still talking**. Surprise ("guess what"): brow flash | once per utterance, onset 400-700 ms |
| Heard / thinking | existing look; concern or soft face at once when the register is grave instead of the furrow; vary: lip press, one-sided pull, look aside only, quick "good question" brows | one variant per turn, never the same twice |
| Speaking: start | look away briefly on a long answer, back within 1 s | none on short answers |
| Speaking: emphasis | as now (his manner), scaled by register | |
| Speaking: questions | yes/no or tag question: small raise on the last stressed word; wh-question: slight frown from the start | 0.3, 0.2 |
| Speaking: content | smile or interest that follows the sentence, not a keyword alone; onset at least 400 ms | corners up to 0.35 while talking |
| Speaking: his jokes | the wry smirk (`mouthSmirkRight` with a little dimple, one brow) **after** the line, into the pause; the warm smile if the head lacks the key | 0.5, onset 350 ms, hold 1 s |
| Turn end | eyes on the visitor, then by register: small smile, single nod, or only stillness; brows up a touch after a question back | within 0.3 s of the last sound, 1.5 s |
| Idle | as now; no idle smiles for 30 s after a grave turn | |

Small things (nod, brow flash, blink) need their own layer beside `ExpressionPlayer`, which runs one expression and
fades out the previous one.

## 4. Signals

```mermaid
flowchart LR
  V[visitor words<br/>partial and final] --> R[register]
  M[mood message] --> R
  P[visitor pauses, VAD] --> L[listening layer]
  V --> L
  T[reply sentences and cue tags] --> D[director]
  A[viseme stress, loudness, pauses] --> E[emphasis]
  R --> L
  R --> D
  R --> E
  L --> F[face]
  D --> F
  E --> F
  F --> X[mouth layer: lip-sync wins]
```

Use them in this order:

1. **What the client already has** (phase 1): transcripts (partial too), `mood`, reply sentences, the viseme track,
   VAD pauses, and `turn.end.joke` (send `scene.jokes` while automatic expressions are on, honk still gated by its own
   setting; check how often jokes are marked). No protocol change, no new cost beyond the joke note in the prompt.
2. **A tag per sentence from the reply LLM** (phase 2). It knows what it means, which word lists don't.
3. **Word timings** (phase 2, with 2): the server knows where each sentence starts in the audio.
4. **Prosody from audio** (phase 3): pitch for his emphasis and for question rises; the visitor's pitch for the
   low-pitch backchannel cue, computed on the device.
5. **The visitor's face**, camera on only (phase 3): smile back when they smile, on the device, nothing sent.

### 4.1 Sentence tags (phase 2)

- The reply starts a sentence with an optional marker such as `[warm]`, removed from the stream before moderation,
  display, speech and history, as `[joke]` is today (`server/src/engines/joke-mark.ts`). No extra call, no added wait.
- Closed list: `warm`, `amused`, `wry`, `interested`, `surprised`, `considering`, `serious`, `concerned`. Anything else
  in that position is stripped and ignored. The instructions live in a config file beside `config/tone.md`, never in
  code or the persona.
- Protocol, additive: `{ type: 'cue', t, tag }`, `t` in seconds of the turn's audio (omitted without audio). Old clients
  ignore it; a client without cues keeps the word lists.
- Safety: a tag can only pick from the list; the register (from the visitor's words and moderation) overrides it; a
  blocked sentence sends none, and a refusal is grave. A visitor asking for an angry face gets nothing new.
- Measure first (`scripts/`, both the main and the fallback model): how often tags are right, missing or leak. If poor,
  the alternative is a small Workers AI classifier per sentence beside the Llama Guard check, never waited for (about
  220 ms against the guard's 170 ms, so some tags would arrive late) and billed per sentence.

## 5. Rules of taste

- **Less is more.** One noticeable expression per 6 s at most, two library ones a reply, most sentences none; never the
  same twice in a row; ±15 % variation; nods and flashes not on a fixed beat.
- **Lip-sync stays readable.** While talking: corners up to 0.35, smirk 0.4, eye squint 0.25, head offset 6 degrees, no
  jaw. p/b/m, f/v and ch/sh keep the mouth. `eval.ts --expr all` must not move.
- **No smiles at sad or serious content**, including the baseline one, mirror copies and fillers that sound cheerful.
- **Smiles come and go slowly** (onset and release at least 400 ms) and aren't held beyond about 2 s.
- **Culture:** stay moderate; no winks, no one-brow teasing at the visitor, nothing mocking; no guessing feelings from a
  face. Disgust, anger and fear stay excluded.
- **Kiosk and web:** the kiosk is seen from farther away, often by groups: head moves and brows may read 1.2x there;
  on a phone the face is small, so no subtlety below about 2 mm. Neither adds sound or UI.
- **Reduced motion:** no nods or head poses, slow onsets, no idle expressions; faces only.
- **Liveliness**, a per-visit setting `liveliness`: `calm` (0.6x strength, half as often, no grin), `normal`, `lively`
  (1.2x, a bit more often). The caps and the register still apply. Also in the settings registry.

## 6. Plan

Effort is relative (S, M, L). Lip-sync eval unchanged is a gate in every phase.

| Phase | What | Effort | Beads |
| --- | --- | --- | --- |
| 1a | Register and restraint: one place for mood and words, baseline smile by register, concern while listening, emphasis scaled; smirk kept through speech | M | owyn-xpe.1 |
| 1b | Listening and turn-end: small-gesture layer, backchannel nods at pauses, specific reactions, end-of-turn smile or nod | M | owyn-xpe.2 |
| 1c | Speaking: question brows, wry smirk after jokes, smile envelopes, caps, `liveliness` setting | M | owyn-xpe.3 |
| 1d | Judging: scripted conversations, clips, counts; review by Owyn | S | owyn-xpe.4 |
| 2 | Sentence tags, `cue` message, timing from the alignment | M | file after phase 1 |
| 3 | Pitch (his and the visitor's), smiling back with the camera on, variants fitted to a conversation recording | L | file after phase 2 |

### As built (phase 1)

[client.md](client.md#register) describes it. Differences from the proposal:

- With batch STT (the dev default) the words arrive only once the visitor has finished, so concern and the specific
  reactions start then; prod's streaming STT gives them while they talk.
- Backchannel nods are the existing "heard you" nod at the visitor's pauses, made rarer and smaller inside a sentence;
  no separate nod on low pitch (phase 3).
- The wry face is `mouthSmirkRight` after every joke the reply model marks (light or neutral turns). Owyn didn't answer
  the questions in section 7, so the proposal's values stand.
- No voice command for liveliness.
- Joke marks, prod settings, 10 typed turns (2027-01-01): all 3 requests for a joke marked, none of the 7 other
  questions.

Judging (owyn-xpe.4): `npx tsx tools/expressions/clips.ts <outDir>` films the four scripted conversations
(`scenarios.ts`) in the real client with a stand-in server and a tone for a voice (`--root` an older checkout,
`--textured` and `--plain` for Owyn's blind pairs, share only); `counts.ts` counts them without rendering. Four rounds,
before phase 1 / after:

| state | brow raises/min | nods/min | smiles/min | time smiling |
| --- | --- | --- | --- | --- |
| hearing | 0 / 0 | 0 / 0 | 0 / 3.5 | 0 / 8 % |
| thinking | 35 / 27 | 62 / 62 | 0 / 0 | 0 / 6 % |
| speaking | 22 / 15 | 12 / 9 | 3.1 / 3.6 | 12 / 15 % |
| idle | 0 / 0 | 0 / 0.6 | 0 / 4.8 | 0 / 12 % |

A smile counts from a corner weight of 0.25, so the 0.1 baseline smile doesn't. "Thinking" is short, so its rates are
the "heard you" nod and brow flash once per pause. His reading: 8 raises a minute (not a conversation).

### Tests

- **Unit:** the director and register are pure: scripted events in, expressions out. A table of sad, distressed,
  hostile, joking and plain turns; hard rule: zero smile weight from any layer in grave.
- **Counts:** from a scripted 3-minute conversation, per state and minute: nods, raises, smiles, time smiling. Compare
  with his numbers (2.2) and, once he records one, with a real conversation.
- **Clips:** the same script before and after, clay for agents, textured for Owyn; where he has footage, side by side
  with his video using the overlay and [mirror tools](../art/mirror-capture.md#comparison-owyn-5v751).
- **Rating by Owyn:** blind A/B pairs (about 8 short clips): "more like me?", "anything odd or too much?".

## 7. Questions for Owyn

1. Would you record about 5 minutes of a real conversation (camera on you, someone asking what visitors ask, including
   one joke and one serious subject)? It stays on the share. It is the only way to get your own rates and habits.
2. The wry smirk after your jokes: yes? Which side, and how often?
3. How lively by default: as calm as your reading, or more than that for visitors?
4. When someone shares something sad, is a still, attentive face with slightly raised inner brows right, or more visible
   concern?
5. Nods while the visitor talks: do you nod a lot, or mostly hold still?
6. Should "calm down" / "be livelier" work by voice, and the kiosk be livelier than the web?
7. May the reply model add face tags (phase 2), once measured?
