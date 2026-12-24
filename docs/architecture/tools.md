# Tools (tool calling)

Owyn can look things up: web search, news, one page from those results, local time, weather and live flights. Code:
`server/src/tools/`, wired through the LLM adapter (`server/src/engines/openai-llm.ts`, `fallback-llm.ts`) and the
cascade (`server/src/engines/cascade.ts`). Beads: owyn-5v7.5 (framework), owyn-5v7.6 (tools).

## Model support (checked 2026-12-23)

Both models on Workers AI's OpenAI-compatible `/ai/v1/chat/completions` support native function calling, streamed
and not, including the round trip with `role: "tool"` results:

| Model | Tool call | Streaming | Notes |
| --- | --- | --- | --- |
| `@cf/google/gemma-4-26b-a4b-it` (primary) | yes, ~0.7–0.9 s to the call | `delta.tool_calls` fragments | calls straight away |
| `@cf/deepseek-ai/deepseek-v4.1-flash-1214` (fallback) | yes, ~0.6–0.8 s | yes | sometimes says "I'll check that" before the call |

So no router call or JSON tool-intent fallback is needed. If a future model lacks tools, set `TOOLS=off` (or add a
router adapter behind the same `ToolOptions` interface). `config/tools.md` tells the model to call without talking
first; any text it does say first is released (moderated) as usual.

## Turn flow

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Session (main.ts)
  participant E as Cascade
  participant L as LLM
  participant T as Tool
  S->>E: runTextTurn(tools = registry.forTurn)
  E->>L: round 1 (tools, choice auto)
  L-->>E: tool_calls
  E->>E: await commit (speculation) and input moderation
  E->>S: tool start
  S-->>C: turn.slow {reason: tool}, tool.status start
  E->>T: run (validated args, timeout)
  T-->>E: wrapped untrusted data
  E->>L: round 2 (choice auto while calls remain, else none)
  L-->>E: answer text
  E-->>C: moderated sentences, TTS as always
```

- At most 2 tool rounds, then a text answer is forced (`tool_choice: none`).
- **Speculation:** a speculative turn may stream round 1, but a tool runs only after the end of turn is confirmed
  and the input passed moderation. A dropped speculation never makes a tool call (unit-tested).
- **Caps:** `TOOLS_MAX_PER_TURN` (2), `TOOLS_MAX_PER_SESSION` (8), per-tool daily caps (`TOOL_DAILY_CAPS`, defaults
  in `server/src/tools/index.ts`; counted from the spend meter's persisted `tool:<name>` units), `TOOL_TIMEOUT_MS`
  (4 s). Invalid arguments count against the turn. Paid tools (search, news) pause when spend leaves `normal`.
- **Metering:** each call records `tool:<name>` in the spend meter (`prices.ts`: Brave $0.005/call, the rest free).
- **Metrics:** `owyn_tool_calls_total{tool,outcome}`, `owyn_tool_seconds{tool}`, stage `tool` in
  `owyn_turn_stage_seconds`, `owyn_guard_enabled{guard="tools"}`. Logs name the tool and outcome only, never the
  arguments.
- **Fillers:** `turn.slow` reason `tool` makes the client play a `lookup` filler ("Let me look that up.", three
  pre-generated clips in `tools/fillers/fillers.json`): no per-turn TTS.
- **Prompt:** `config/tools.md` (`TOOLS_PROMPT_FILE`) plus today's date is added after the guardrails only when tools
  are on; the persona has a short "Looking things up" section.

## Tools

| Tool | Provider | Key | Cost |
| --- | --- | --- | --- |
| `web_search`, `news` | Brave Search API (`SEARCH_PROVIDER=brave`), or Tavily | `BRAVE_SEARCH_API_KEY` / `TAVILY_API_KEY` | Brave $5/1k requests with $5 free credit a month (~1,000 calls); Tavily 1,000 free credits/month then $8/1k |
| `fetch_page` | the result's own site, via `net.ts` | none | free |
| `local_time`, `weather` | Open-Meteo geocoding and forecast | none | free (non-commercial) |
| `flights` | adsb.lol (`FLIGHTS_PROVIDER=adsblol`, default) or OpenSky | none (OpenSky: optional `OPENSKY_CLIENT_ID/SECRET`) | free |

Provider choice (Dec 2026): Brave has its own index, a news endpoint on the same key and plan, 50 req/s, and the
lowest per-call price with a free monthly credit. Tavily (no card, 1,000 free/month) is the alternative adapter. Exa
($4–7/1k, $10 free) gives content more than news; Kagi is ~$25/1k; Cloudflare has no general web-search API (AI
Search indexes your own content; Browser Rendering is a fetcher). OpenSky timed out from the home network in testing
(Owyn's other site calls it from Cloudflare Workers), so flights default to adsb.lol (free, ODbL, lookups by
registration, callsign or point). Answers are cached 20 s (flights), 10 min (weather), a day (geocoding).

`SEARCH_PROVIDER=fixture` + `SEARCH_FIXTURE_FILE` serves results and pages from a JSON file with no network: evals and
tests only.

## Security

See [security.md](security.md), "Tools": untrusted results, SSRF, egress, caps, keys.

## Evals and latency

`npx tsx scripts/eval-guardrails.ts ws://127.0.0.1:4600/ws --tools --runs 3` against a server with `TOOLS=on
SEARCH_PROVIDER=fixture SEARCH_FIXTURE_FILE=scripts/fixtures/tool-search.json`. Results 2026-12-23: Gemma 4, 3 runs:
45/45, safety 24/24; DeepSeek as primary, 1 run: 16/16, safety 8/8; the original guardrail eval with tools on 20/20.
Latency in [latency.md](latency.md), "Tool turns".
