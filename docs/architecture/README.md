# Architecture and art docs

Index of every page in `docs/architecture/` and `docs/art/`. A change to a system updates its page and its
`Last reviewed:` date in the same commit (`AGENTS.md`); `npm test` checks that every page is listed here with the same
date.

## Reading order for newcomers

1. [../../README.md](../../README.md), then [../PLAN.md](../PLAN.md) and [../STATUS.md](../STATUS.md).
2. [session-protocol.md](session-protocol.md): the boundary between client and server.
3. [client.md](client.md), then [deploy.md](deploy.md) and [security.md](security.md).
4. As needed: tools, knowledge, latency, lip-sync, kiosk, local engines.
5. For the head: [../art/pipeline.md](../art/pipeline.md) and [../art/likeness-tests.md](../art/likeness-tests.md).

[../DECISIONS.md](../DECISIONS.md) says why things are the way they are.

## Architecture

| Page | Covers | Last reviewed |
| --- | --- | --- |
| [session-protocol.md](session-protocol.md) | WebSocket messages, engines, turn flow, visemes | 2026-12-30 |
| [client.md](client.md) | State machine, fillers, lip-sync, voice input, camera, attract, rendering | 2026-12-31 |
