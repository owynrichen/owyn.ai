# Testing and coverage

Last reviewed: 2026-12-24

`npm test` runs the vitest suites (client, server, tools and docs checks). Tests sit beside the code (`*.test.ts`) or in
`src/test/` and `server/test/`.

`server/test/main-*.test.ts` run the real `server/src/main.ts` in-process on a free port with a `ws` client, through
`server/test/harness/main-server.ts`: the environment is emptied, the engine adapters are fakes and `fetch` is stubbed,
so no secret or network is used.

The `tools/` and `scripts/` commands do their work on import, so their tests run them with `tools/test/script.ts`
(`runScript`: sets argv, catches `process.exit`) and mock the browser, child processes, network and any write into the
repo.

The 3D, camera and scene-editor suites run real three.js in Node on a synthetic head (`src/test/synth-head.ts`; no
photos or scan). Only what needs a GPU or browser is stood in for (`src/test/fake-webgl.ts`: renderer, PMREM, canvas
context; loaders, `Worker`, MediaPipe). Shaders are checked by running `onBeforeCompile` on three's own shader
source; what they draw is left to `tools/realism` and the browser.

## Coverage

`npm run test:coverage` runs the same tests with V8 coverage (`@vitest/coverage-v8`) and writes `coverage/` (gitignored;
open `coverage/index.html`). Counted: `src`, `server/src`, `shared`, `tools` and `scripts`, including files no test
imports. Settings are in `vitest.config.ts`.

The CI `check` job runs it, fails below the floor, adds a table by area to the job summary
(`scripts/coverage-summary.ts`) and uploads the report as the `coverage` artifact.

The floor (`thresholds`) only goes up: when coverage rises, raise it to just under the new figure in the same commit.
The target is 90% lines, statements and functions, and 85% branches.

## Browser smoke tests

`npm run test:browser` starts the Vite client and a mock session server (`e2e/mock-server.ts`), and drives headless
Chrome (software GL; `CHROME_PATH` overrides the installed Chrome) through `e2e/client.e2e.ts`: the head loads in clay,
the panel and Settings open, a typed turn shows captions and moves the mouth, the scene editor opens, and nothing logs
a console error. Port 8300 (`OWYN_E2E_PORT`). The CI `browser` job runs it; `image` waits for it.

To add one, add an `it` to `e2e/client.e2e.ts`: `open(query)` waits for the head and the session. Script new server
behaviour in the mock using `shared/protocol.ts` types, and use `?debug=1` hooks (`window.__owyn`, `window.__owynMouth`)
to observe the client.
