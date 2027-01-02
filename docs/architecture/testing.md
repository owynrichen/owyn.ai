# Testing and coverage

Last reviewed: 2027-01-01

`npm test` runs the vitest suites (client, server, tools and docs checks). Tests sit beside the code (`*.test.ts`) or in
`src/test/` and `server/test/`.

`npm run typecheck` uses TypeScript 7 with the browser DOM types; `HTMLElement.hidden` can also be `"until-found"`,
so panel toggles convert it to a boolean while retaining its truthiness.

`server/test/main-*.test.ts` run the real `server/src/main.ts` in-process on a free port with a `ws` client, through
`server/test/harness/main-server.ts`: the environment is emptied, the engine adapters are fakes and `fetch` is stubbed,
so no secret or network is used.

`vision.test.ts` and `main-vision.test.ts` cover pictures: the pieces, every refusal, limit and failure over the protocol, and that he never says "nobody" about a covered picture or makes up a smile.
`scripts/check-people.ts`, run by hand against the live models (about $1), measures how well he describes generated people
and whether everyone gets the same answer ([results](vision-spec.md#results-generated-people)).

`main-crash.test.ts` sends that server hostile frames and requests, then fuzzes it from a fixed seed. The harness leaves out
the server's last-resort error handlers, so an error that would crash it fails the run. `VITEST_FUZZ_SEED` and
`VITEST_FUZZ_FRAMES` try other seeds and longer runs.

The `tools/` and `scripts/` commands do their work on import, so their tests run them with `tools/test/run.ts`
(`runScript` captures output and exit, while `run` propagates errors; both set argv and reset modules) and mock the browser, child processes, network and any write into the
repo.

Session timeout tests advance fake timers while keeping socket I/O real, and synchronize on replies or received frames.
The feed, page and robots parser pathological-input checks measure worker CPU rather than elapsed wall time, with a separate wall timeout.
### Timing on a busy machine

The tests must pass on a machine that other work is using.

- **Wait for a condition, never for a time:** `vi.waitFor`, `until`/`next` (`server/test/harness`), Playwright's waits,
  or the promise of the load itself. A sleep is only right before checking that something did *not* happen.
- **Limits only catch hangs:** 120 s per test and hook, and 30 s for `vi.waitFor` (`tools/test/setup.ts`; its own
  default is 1 s), `expect.poll` and the server harness. Don't add a tighter one. Only the heaviest suites set longer.
- **Workers follow the load:** `vitest.config.ts` starts one per free core (1-minute load average), never fewer than two.

The 3D, camera and scene-editor suites run real three.js in Node on a synthetic head (`src/test/synth-head.ts`; no
photos or scan). Only what needs a GPU or browser is stood in for (`src/test/fake-webgl.ts`: renderer, PMREM, canvas
context; loaders, `Worker`, MediaPipe). Shaders are checked by running `onBeforeCompile` on three's own shader
source; what they draw is left to `tools/realism` and the browser.

`src/test/scene-poses.test.ts` puts the real head, body, clothes and props in that stand-in browser (`src/test/stage.ts`) and measures
clipping, resting hands and arm jumps in every scene over time, and the waist again with cloth on ([what it checks](../art/scene-poses.md#checks)).

## Coverage

`npm run test:coverage` runs the same tests with V8 coverage (`@vitest/coverage-v8`) and writes `coverage/` (gitignored;
open `coverage/index.html`). Counted: `src`, `server/src`, `shared`, `tools` and `scripts`, including files no test
imports. Settings are in `vitest.config.ts`.

The CI `check` job runs it, fails below the floor, adds a table by area to the job summary
(`scripts/coverage-summary.ts`) and uploads the report as the `coverage` artifact.

The floor (`thresholds`) is 96% lines, 95% statements and functions, and 88% branches, a few points under the figures
when it was set (99 / 98 / 98 / 91). It only goes up; 90% (85% branches) is the target it must never drop below. New
code comes with tests.

Excluded, and nothing else (add a reason here and in `vitest.config.ts` for any new one):

| Excluded | Why |
| --- | --- |
| `*.test.*`, `test/` folders, `*.d.ts` | Tests, their helpers and type declarations |
| `scripts/check-*.ts`, `scripts/smoke-*.ts`, `tools/webgpu/{page,parity}.ts` | Verification harnesses run by hand against real Chrome, a running server or live providers. They are test code; mocking the thing they check would prove nothing |
| `tools/icons/make.ts` | Only drives Chrome to render and draw the icons; its committed output is checked by `server/test/web-meta.test.ts` (sizes, and that it is of the live head) |
| `tools/expressions/clips.ts` | Films the client in a real Chrome ([expressions](expressions-in-conversation.md#as-built-phase-1)); its scripts and counts are tested |

Python scripts aren't counted: V8 measures only JavaScript and TypeScript. The realism suite's have self-tests on synthetic images, run by
hand on the Mac: `tools/likeness/realism_test.py`, `tools/realism/texture.py --self-test`, `tools/mirror/depth_fit.py --self-test`, `tools/capture/dryrun.py --self-test`, and `tools/gnm/compare.py` and `moves.py --self-test`. The browser smoke tests don't add
to the figures. Shader code is checked for what it injects, not for what it draws.

## Browser smoke tests

`npm run test:browser` starts the Vite client and a mock session server (`e2e/mock-server.ts`), and drives headless
Chrome (software GL, a fake audio device; `OWYN_CHROME` overrides the installed Chrome) through `e2e/client.e2e.ts`: the head loads in clay,
the panel and Settings open, a typed turn shows captions and moves the mouth, the scene editor opens, and nothing logs
a console error. `e2e/vision.e2e.ts` runs the real face-covering models on a generated face: the face is gone, the bytes shown are the bytes approved, nothing goes to another
site, and each missing model means no picture.
`e2e/commands.e2e.ts` says "turn on your camera" to the real server with fake models, taps "Allow camera", then turns
it off by words; it also asks for the hangar and the suit and checks what the page reports. `e2e/look.e2e.ts` goes from "What do you see?" to the answer: the real page, face
covering and server with fake models (`server/test/harness`), and a camera that shows the generated face. The picture that arrives is the one shown, with the face covered. Its page draws no 3D: software
WebGL would keep the detectors waiting. Each file's Vite server takes a free port (`e2e/harness.ts`), so checkouts can run side by side. The CI `browser` job runs it; `image` waits for it.

To add one, add an `it` to `e2e/client.e2e.ts`: `open(query)` waits for the head and the session. Script new server
behaviour in the mock using `shared/protocol.ts` types, and use `?debug=1` hooks (`window.__owyn`, `window.__owynMouth`)
to observe the client.
