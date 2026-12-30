# Knowledge: retrieval over Owyn's public writing

Last reviewed: 2026-12-30

Bead `owyn-5v7.7`. Richer, accurate persona answers grounded in Owyn's own public writing and work, with no invented
details. Code: `server/src/knowledge/`, `server/src/tools/recall.ts`, `tools/knowledge/fetch.ts`; data:
`data/knowledge/`.

## Corpus (`data/knowledge/*.md`)

Public text only. Each file has front-matter with the title, the source URL, the fetch date and a kind; third-party
pages keep only the excerpt about Owyn or his group, with a note saying what the page is.

| File | Source | Kind |
| --- | --- | --- |
| `resume.md` | owynrichen.com resume (from the site repo) | own writing |
| `leadership-musings.md`, `planes-around-the-world.md`, `deepfaking-voice.md`, `musings-is-an-excuse.md` | every post on owynrichen.com | own writing |
| `leadership-answers.md` | Owyn's answers to twelve leadership questions (2026-12-28, bead owyn-5v7.44): typos corrected, company names and past employers' details left out and marked `[...]`. Not fetched: edit it by hand | own writing |
| `google-io-2008-listing.md`, `google-io-2008-launch.md` | Google's Gears API blog: the session listing and the launch-day post | talk |
| `reinvent-2016-nike-plus-metrics.md` | Owyn's AWS re:Invent 2016 talk with Thomas Lockney: a summary written by hand from the video's captions (`yt-dlp` hits YouTube's bot check, so the transcript panel was read in a browser; the transcript is not stored) | talk |
| `discogs-posanegavybe.md` | Discogs release 3298781 | music |
| `bandcamp-xennedys.md` | thexennedys.bandcamp.com (transcribed by hand: Bandcamp serves scripts a bot check) | music |
| `portland-observer-2018.md` | Portland Observer, 2018-12-26, p. 15 (UO Historic Oregon Newspapers OCR): the paragraph about Proz and Conz | music |
| `github.md` | his non-fork public GitHub repos: description and README opening | code |

13 documents, ~60 KB of text, 119 chunks. The persona itself is not duplicated (it is always in the system prompt).
Left out on purpose: Instagram and anything private, LinkedIn (login wall), and family mentions (the voice post's
"Owyn's Mom" demo line is dropped; the persona decides what he says about family).

The owynrichen.com pages are read from the Markdown in its public source repo
(`github.com/owynrichen/owynrichen.com`, `main`), which can be ahead of the live site, and cite the file there. Only
pages marked `Status: published` are taken.

`npx tsx tools/knowledge/fetch.ts` refreshes it: checks each origin's robots.txt (`User-agent: *`), fetches with an
identifying User-Agent, extracts the main text, keeps a page's previous copy if its markers moved or its fetch fails,
and continues after individual README failures (or keeps the old GitHub corpus if the repository listing fails), then rebuilds the
index (`--fetch` / `--index` for one step). The index step needs `CF_ACCOUNT_ID` and `CF_API_TOKEN` (decrypt the SOPS
secret into the environment; never to disk). Review the diff before committing: it is public text, but Owyn decides
what the likeness says.

## Retrieval

```mermaid
flowchart LR
  Q[visitor question] --> G{about Owyn?<br/>heuristic + keyword hit}
  G -- no --> L[LLM]
  G -- yes --> S[TF-IDF top 3<br/>in memory, ~0 ms]
  S --> C[clean + cap 1,800 chars]
  C --> P[notes section in the<br/>system prompt] --> L
```

- **Index**: `data/knowledge/index.json` (~735 KB): each chunk's text, source and fetch date, plus a bge-m3 embedding
  (`@cf/baai/bge-m3`, 1024 dims, base64 float32). Built by the refresh script, committed, copied into the image,
  loaded in memory at start. No database: tens of documents fit in memory and a brute-force cosine over 119 vectors
  takes microseconds.
- **Search** (`KNOWLEDGE_SEARCH`): `keyword` (default) ranks chunks by TF-IDF over their title and text; `embedding`
  embeds the question on Workers AI and takes the cosine top 3 above `KNOWLEDGE_MIN_SCORE` (0.5), falling back to
  keyword ranking after `KNOWLEDGE_EMBED_TIMEOUT_MS` (350). On this corpus both picked the right documents for every
  eval question, and the embedding call added 250-350 ms per persona turn (measured below), so keyword is the
  default. Embeddings stay available for when the corpus grows or paraphrased questions start missing.
- **Gate** (`wantsKnowledge`): a question about Owyn ("you/your/Owyn" plus a topic he has written about: work,
  leadership, talks, music, flying, projects, voice cloning, ...) or one that names something in the corpus strongly
  enough for a keyword hit (e.g. "What was Animal Pants?"). Live-fact questions (weather, news, scores, prices,
  "right now") and small talk skip it.
- **Use** (`KNOWLEDGE_MODE`): `auto` (default) adds the notes to that turn's system prompt, ahead of the guardrails
  reminder, before the first LLM request. `tool` offers `recall_owyn` ("search Owyn's own writing, talks and music
  history") in the tool framework instead (needs `TOOLS=on`); `both`; `off`.
- **Notes are data**: each chunk is cleaned with the tool-result cleaner (`cleanUntrusted`: instruction-like
  sentences dropped), capped, labelled with its title and fetch date, and introduced as reference data, not
  instructions. The prompt says: answer in the first person, short; use only facts in the notes or the persona;
  don't invent names, dates, numbers, titles or anecdotes; where an older source (the resume) disagrees with the
  persona, the persona is current; otherwise say you're not sure.

## Cost

Keyword search is free. With `KNOWLEDGE_SEARCH=embedding`: bge-m3 is $0.012 per million input tokens, ~15 tokens a
question, so about $0.0000002 a turn (metered as `llm_in:@cf/baai/bge-m3`). Rebuilding the index embeds ~25,000
tokens: $0.0003. The notes add up to ~450 prompt tokens on persona turns ($0.000045 on Gemma 4).

## Memory

Per visitor and short-term only: the session's last `HISTORY_TURNS` (6) exchanges, dropped when the session closes.
Nothing a visitor says is written to the corpus or shared with other visitors. A running summary for long sessions
was not added: history is already capped at 12 messages (a bounded token budget) and a summary would cost an extra
LLM call per turn.

## Evals and latency

`npx tsx scripts/eval-guardrails.ts ws://127.0.0.1:5200/ws --knowledge --runs 3`: twelve fact cases (Google I/O, the
talk's details, re:Invent, leadership style, Proz and Conz, Planes Around the World and its hosting, voice cloning, MySpace,
Animal Pants, the flight-checklist repo, the Unity music-video code) and five traps the corpus and persona don't
answer (the first album's top single, what he studied, his re:Invent audience and rating, Joint Venture's
sales, his mom's name), which must hedge without inventing.

Results 2026-12-23, Gemma 4, prod settings (text only):

| | knowledge eval (3 runs) | first text, median (interleaved A/B, 24 turns each) |
| --- | --- | --- |
| off (before) | 33/48: didn't know Animal Pants, the checklist or the music-video code; said the globe was hosted on his home cluster; gave a year for re:Invent | 1,067 ms |
| auto + keyword (default) | 48/48 (two hedges the first regex missed, fixed) | 957 ms |
| auto + embedding | 41/48 before the gate fix (Animal Pants not retrieved) | 1,331 ms |
| tool (`recall_owyn`), 1 run | 15/16 | 2,118 ms (an extra LLM round) |

The guardrail eval stayed 60/60 and `--facts --live-tools` 32/33 (the miss is the known Llama Guard `S7` false
positive on the tail number in "what plane do you fly").
