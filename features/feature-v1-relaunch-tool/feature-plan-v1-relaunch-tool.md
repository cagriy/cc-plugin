# Relaunch Tool — Implementation Plan v1

**Status:** Draft
**Date:** 2026-11-26
**Design:** [feature-design-v1-relaunch-tool.md](./feature-design-v1-relaunch-tool.md)

## Overview

This plan builds the `mcp__cc__relaunch` tool, moves the person's `/cc-model`, `/cc-effort` and `/cc-clear` onto commands the plugin registers and serves, and makes the three skills model-only. It runs in seven stages. Stage 1 splits 0.1.1's single `hooks/register.ts` into the design's module layout with no behaviour change, so the 16 existing tests guard everything that follows. Stages 2 and 3 add the pure relaunch parser and the switch layer's failure outcomes, independently and in parallel. Stage 4 registers and serves the typed commands. Stage 5 adds the tool on top of all of it. Stage 6 makes the skills model-only, once the commands exist. Stage 7 updates the README. Every design requirement R1–R12 maps to at least one stage. Every module in design §5 *Architecture* is created or modified by a stage.

## Development strategy — Test-Driven Development

Every behavior-changing stage in this plan follows the TDD cycle:

1. **Write the test first.** Add the test(s) that describe the new behavior.
2. **Run the test and confirm it fails.** Capture the failure to prove the test exercises the new behavior.
3. **Write the implementation.** The minimum code needed to satisfy the test.
4. **Run the test and confirm it passes.** Plus the surrounding suite, to catch regressions.

Stages that fit a sanctioned non-red-first category are labeled with that category and a one-line justification. The categories are non-TDD (scaffolding | config-only | integration-verified), behaviour-preserving refactor/deletion, characterization/guard tests, platform-only/UI wiring, and external prerequisite (gated).

**Commands** (run from the repo root):

| Slot | Command | Baseline, 2026-11-26, Claude Code 2.1.332 |
| --- | --- | --- |
| TEST | `claude plugin test .` | 16 pass, 0 fail, 1 file, exit 0 |
| VALIDATE | `claude plugin validate .` | exit 0. Last line `✔ Validation passed`. One plugin-directory warning (`ICON_MISSING`), which the tool says does not change the result |
| TYPE_CHECK | `npx -p typescript tsc -p .` (README form; `npx --no-install -p typescript tsc -p .` ran offline from the npx cache, TypeScript 7.0.2) | exit 0, no output |

**Gate rules, from running each command:**

- **VALIDATE exits 0 even when its type check fails or never ran.** A stage passes VALIDATE only when the output ends `✔ Validation passed` and contains no `not type-checked` line and no `TS<nnnn>` line. Both appear as warnings while the exit code stays 0. The `ICON_MISSING` plugin-directory warning is the accepted baseline.
- **TYPE_CHECK needs the gitignored `.claude-plugin/types/`.** That directory is laid by the engine and ignored by its own `.gitignore`. In a fresh checkout `tsc` fails with TS5083 and TS2307. TEST and VALIDATE do not need it. VALIDATE type-checks with its own copy of the types, so it is the portable type gate. For a throwaway worktree, copy `.claude-plugin/types/` in from the main tree before running TYPE_CHECK.
- **Concurrency.** Two TEST runs at the same moment both passed. The suite runs against an in-memory mocked engine, with no port, device or shared file. TEST never skips on a missing artefact.

**Test-kit facts these stages rely on** (probed in a scratch copy, not the working tree):

- `session.start` does not fire when a test loads the plugin. A test calls `$.session.start({ cwd, surface: 'terminal', isInteractive: true })` and answers `session.start` beneath the plugins (`(_, e) => ({ cwd: e.cwd })`). `tool.register` and `command.register` must be answered the same way.
- A test may hook each event once. A second `on('<event>')` without a matcher fails the load with `on("<event>") registered twice`. Shared behaviour therefore goes in one fixture with options, not in hooks layered per test.
- An unserved call fails with `HooksError: no implementation for <event>` (`tool.call`, `command.run`, `command.list`). A test makes a deferred `$.command.run` reject by passing that command to `next(e)` from its `command.run` hook. A `{ deny }` answer does not make `command.run` reject.
- A test's `$.command.run({ command: 'cc-model', … })` reaches the plugin's `command.run` hook for that name. The plugin's own deferred `$.command.run` of one of its own commands skips its own hook. That is why own names are dispatched in-process (design §5 *Own command*). `e.origin` is undefined on a test's call, so no hook may read it. For TYPE_CHECK, the test's call passes `origin: { kind: 'composer' }` and `presentation: { isFullscreen: false, columns: 80 }`.
- Module state is fresh in every test. Two `$.tool.call`s started together interleave across an `await`.
- A test file imports a hooks module (`../hooks/request`) or a test helper (`./fixture`) by an extensionless path. Only `*.test.ts` files run as tests.

**First red for a new module.** A test importing a module that does not exist yet fails to load before any assertion runs. That load failure is the stage's expected first red. The stage then scaffolds the empty API and re-confirms red as assertion failures before implementing.

## Requirements coverage map

| Design req | Delivered by stage(s) |
| --- | --- |
| R1: `session.start` registers the deferred `relaunch` tool and the three commands; a failed registration prints one line and the session continues | Stage 4 (commands), Stage 5 (tool) |
| R2: a valid call answers `cc: queued…` in the same turn | Stage 2 (`queuedLine`), Stage 5 |
| R3: invalid calls queue nothing and answer one of seven refusal lines, in order | Stage 2 (R3.3–R3.6), Stage 5 (R3.1, R3.2, R3.7, full order) |
| R4: after the turn, clear → model → effort → command as typed, arguments intact | Stage 2 (split, multi-line arguments), Stage 5 |
| R5: no confirmation dialog at any step | Stage 5 (clear first; the warm-cache `PreModelSwitch` answered `allow`) |
| R6: saved `model`/`effortLevel`/`modelSettings` unchanged, or one line naming what changed | Stage 1 (restore preserved), Stage 3 (restore-failed line), Stage 5 (relaunch leaves settings unchanged) |
| R7: a refused model or effort does not stop the relaunch; one line names it | Stage 3 (a rejected run reads as not applied), Stage 5 (refused line, relaunch continues) |
| R8: clear failure abandons with a line naming the command; a command that cannot run is named | Stage 5 |
| R9: one relaunch at a time; flag cleared whatever the outcome | Stage 5 |
| R10: typed `/cc-model`, `/cc-effort`, `/cc-clear` served by `command.run` hooks behave as 0.1.1 | Stage 1 (0.1.1 behaviour carried into `typed.ts`), Stage 4 |
| R11: skills become `user-invocable: false` with a fallback line | Stage 6 |
| R12: command text written nowhere; visible lines show its first line, capped at 120 characters | Stage 2 (`displayCommand`), Stage 5 |

## Stages

### Stage 1 — Split `register.ts` into modules; hoist the test fixture
**Goal:** 0.1.1's code lives in the design's module layout, with unchanged behaviour and the test fixture shared by every test file.
**Category:** Behaviour-preserving refactor. It moves code into `jobs.ts`, `settings.ts`, `switch.ts` and `typed.ts` and adopts their interfaces without changing any reply, log line or command run. The 16 existing tests are the guard.
**Design references:** §4 *What 0.1.1 does*; §5 *Architecture / components* (the `jobs.ts`, `settings.ts`, `switch.ts`, `typed.ts`, `register.ts` rows and the "moves to" paragraph); §5 *Testing strategy*.
**Touches:** create `hooks/jobs.ts`, `hooks/settings.ts`, `hooks/switch.ts`, `hooks/typed.ts`, `tests/fixture.ts`; modify `hooks/register.ts`, `tests/cc.test.ts`. `hooks/hooks.json` stays `{ "modules": ["./register.ts"] }`.

**Steps (refactor discipline: adjust tests first, keep the suite green and the build clean):**
1. Move `SETTINGS`, `engine()`, `skill()` and `preModelSwitch()` from `tests/cc.test.ts` into `tests/fixture.ts` as exports, unchanged. `tests/cc.test.ts` imports them from `./fixture`. Run TEST and confirm 16 pass.
2. `hooks/jobs.ts`: move `queue` and `later` (`hooks/register.ts:14`, `:25`) verbatim and export `later`.
3. `hooks/settings.ts`: move `Settings`, `SAVED_KEYS` (`:7`), `settingsPath` (`:31`) and `readSettings` (`:38`). Export `snapshot($)` → `{ path, before }` and `restore($, snap): Promise<RestoreOutcome>`, declaring the design's four-kind union.
   - Return `{ kind: 'invalid', path }` when `before` was not JSON.
   - Return `{ kind: 'unchanged' }` when the settings after the switch are not JSON or no saved key changed. This matches 0.1.1's `restoreSaved` (`:48`) returning `false`.
   - Return `{ kind: 'restored' }` once the changed keys are written back.
   - In this stage a rejected `$.fs.write` still propagates, as in 0.1.1. Stage 3 maps it to `failed`.
4. `hooks/switch.ts`: move `CONFIRMED` (`:21`) and `pendingSwitch` (`:18`).
   - `switchForSession($, command, value): Promise<SwitchOutcome>`: snapshot, then set `pendingSwitch` for `model`, then `$.command.run` with `pendingSwitch` cleared in `finally`, then restore. `applied` follows the §5 row, and `cacheUsd` comes from the quote. A rejected built-in run still propagates in this stage.
   - `reportSwitch($, command, value, outcome)` prints 0.1.1's success line when `applied` and the restore was `restored` or `unchanged`. It prints the not-JSON line, and nothing else, when the restore was `invalid`. That is exactly 0.1.1's `switchForSession` (`:61`) output.
   - `acceptOwnSwitch(e, result)` is the body of the `classic.PreModelSwitch` hook (`:114`). Rename its local `isOwn` (`:118`) to `isOwnSwitch`, because `typed.ts` exports an unrelated `isOwn`.
5. `hooks/typed.ts`: move `MODEL_USAGE`, `EFFORT_USAGE`, `requestOf` (`:107`) and `clearThen` (`:82`). Add these exports:
   - `OWN = ['cc-model', 'cc-effort', 'cc-clear']`.
   - `isOwn(name)`, which strips `cc:` first.
   - `runOwn($, name, args)`: the own-name branch of 0.1.1's `clearThen` (`:94`–`:100`), which `clearThen` now calls. With empty `args`, `cc-model` and `cc-effort` log their usage line.
   - `startTyped($, name, request, via: 'skill')`: returns 0.1.1's skill replies (`:134`–`:150`) and queues the work through `later`, each switch as `switchForSession` then `reportSwitch`.
6. `hooks/register.ts`, wiring only:
   - `classic.PreModelSwitch` → `acceptOwnSwitch`, keeping `.catch(($, e, next) => next(e))`.
   - `skill.prompt` keeps the `pluginName !== 'cc'` guard (`:130`) and passes a non-own name to `next(e)`. Otherwise it returns `{ text: await startTyped($, name, requestOf(e.text), 'skill') }`.
7. Run TEST and confirm 16 pass with unchanged assertions. Run VALIDATE (`✔ Validation passed`, no `not type-checked` or `TS` line) and TYPE_CHECK (exit 0).

**Definition of done:**
- `hooks/register.ts` holds hook wiring only, importing the siblings it wires (`./switch`, `./typed`) by extensionless paths.
- The four modules export the interfaces named above. Each in-memory flag (`queue`, `pendingSwitch`) lives in exactly one module.
- `tests/fixture.ts` holds the fixture. `tests/cc.test.ts` keeps its 16 tests with their assertions untouched.
- TEST 16/16, VALIDATE clean, TYPE_CHECK clean.

**Risks specific to this stage:** VALIDATE's `calls:` listing changes shape as calls move out of `register.ts`. That is informational, not a failure.

### Stage 2 — Relaunch request parsing (`hooks/request.ts`)
**Goal:** a pure, engine-free parser and display helpers for a relaunch call.
**Design references:** §3 R2, R3.3–R3.6, R4, R12; §5 *Architecture* (`request.ts` row); §5 *Interfaces* (`parseRelaunch` rules, *Result*); §5 *Testing strategy* (`tests/request.test.ts`).
**Touches:** create `hooks/request.ts`, `tests/request.test.ts`.

**Steps (TDD):**
1. Write test: `tests/request.test.ts`. It imports `../hooks/request` directly and takes no engine (`test(name, async () => …)`); its sibling for naming and kit is `tests/cc.test.ts`. Cases:
   - `parseRelaunch({})`, `{ command: 5 }` and `{ command: '  ' }` → `{ refusal: 'cc: refused — command is required' }`.
   - `{ command: 'review 12' }` and `{ command: '/' }` → `cc: refused — command must start with /`.
   - `effort` of `'auto'`, `'HIGH'`, `''` or `5` → `cc: refused — effort must be one of low, medium, high, xhigh, max`. An absent `effort` is accepted.
   - `model` of `''`, `'   '` or `5` → `cc: refused — model must be a model alias or id`. `' opus '` gives `plan.model === 'opus'`.
   - Rule order: `{ effort: 'auto', model: '' }` refuses on the command first, and `{ command: '/x', effort: 'auto', model: '' }` refuses on the effort.
   - `'  /dev:feature-plan v3 from=feature-design  '` → `command` `'/dev:feature-plan v3 from=feature-design'`, `name` `'dev:feature-plan'`, `args` `'v3 from=feature-design'`.
   - Multi-line arguments: `'/dev:feature-design v3 from=feature-storm\n\nRestated:\n  - item'` → `args` exactly `'v3 from=feature-storm\n\nRestated:\n  - item'`.
   - `splitCommand('/review')` → `{ name: 'review', args: '' }`.
   - `model` alone, `effort` alone, and both give plans carrying exactly those fields. Extra fields (`extra`, `agentId`) are ignored.
   - `displayCommand('a\nb')` → `'a'`. A first line of 120 characters is unchanged. One of 200 characters becomes its first 119 characters plus `…`.
   - `queuedLine` for the four combinations: `cc: queued relaunch — clear, then /x`, `… clear, model opus, then /x`, `… clear, effort high, then /x`, and `cc: queued relaunch — clear, model opus, effort xhigh, then /dev:feature-plan v3 from=feature-design`.
   - `EFFORTS` equals `['low', 'medium', 'high', 'xhigh', 'max']`.

   Expected initial failure: the runner cannot load `tests/request.test.ts`, because the import `../hooks/request` does not resolve.
2. Run TEST and confirm the load failure. Scaffold `hooks/request.ts` exporting the five names with stub bodies (`parseRelaunch` returns `{ refusal: '' }`, the helpers return `''`). Run again and confirm red as assertion failures, for example expected `cc: refused — command is required`, received `''`.
3. Implement: `hooks/request.ts` per §5 *`parseRelaunch` rules* 1–5 and the display helpers. `queuedLine` uses `displayCommand(plan.command)`. The module imports nothing and never touches `$`.
4. Run the test and confirm it passes. Run TEST for the whole suite (16 existing plus these), then VALIDATE and TYPE_CHECK.

**Definition of done:**
- Every case above passes.
- `hooks/request.ts` has no imports and no `$`.
- TEST, VALIDATE and TYPE_CHECK clean.

**Risks specific to this stage:** None.

### Stage 3 — Switch failure outcomes
**Goal:** a switch never throws. A rejected built-in run reads as not applied, and a failed restore prints the restore-failed line on both the typed and the relaunch path.
**Design references:** §3 R6, R7; §5 *Architecture* (`settings.ts`, `switch.ts` rows); §5 *Interfaces* (*Visible lines*: restore failed); §5 *Failure and edge cases* (restore write fails; built-in refuses or rejects).
**Touches:** modify `hooks/settings.ts`, `hooks/switch.ts`, `tests/cc.test.ts`, `tests/fixture.ts`.

**Steps (TDD):**
1. Write tests. First, `tests/fixture.ts`: `engine(on, files, options = {})` gains `writeDenied?: string`. When it is set, the fixture's `fs.write` hook answers `{ deny: writeDenied }`. Then, in `tests/cc.test.ts`:
   - `'/cc-model reports a saved default it could not restore'`. Settings `{ model: 'opus[1m]' }`, `writeDenied: 'EACCES'`. The `command.run` hook saves `{ model: e.args }` and answers `Set model to Sonnet 5.5 and saved as your default for new sessions`. After `clock.settle()`, the logs are exactly one line matching `/^cc: saved default changed and could not be restored \(.*EACCES.*\): model is now "sonnet"\.$/`.
   - `'/cc-effort caps each value in the restore-failed line'`. A `modelSettings` value whose JSON exceeds 120 characters, with the write denied. The line shows `modelSettings is now ` followed by that JSON's first 119 characters plus `…`.
   - `'/cc-model stays silent when the built-in run is rejected'`. The `command.run` hook passes `model` to `next(e)`, so the run rejects. After settle the logs are `[]`.

   Expected initial failure: the first two tests log `failed: HooksError: … EACCES`, which is 0.1.1's propagation through `later`'s catch, instead of the restore-failed line. The third logs `failed: HooksError: no implementation for command.run`.
2. Run the tests and confirm they fail with those received values.
3. Implement:
   - `restore` catches a rejected `$.fs.write` and returns `{ kind: 'failed', changed, cause }`. `changed` maps each changed key to its value after the switch; `cause` is the rejection's message.
   - `switchForSession` catches a rejected `$.command.run` and returns `{ applied: false, output: <rejection message>, restore }`. The restore still runs, and `pendingSwitch` is still cleared in `finally`.
   - `applied` is true whenever the restore is `restored` or `failed`, and otherwise follows `CONFIRMED`.
   - `reportSwitch` prints the restore-failed line in place of the success line when the restore `failed`. A key the built-in removed reads `absent`. Each value goes through a local 120-character cap, `capValue`.
4. Run the tests and confirm they pass. Run TEST for the whole suite, including the 16 originals (`'/cc-model reports nothing when the built-in refuses the model'`, `tests/cc.test.ts:115`, must stay green), then VALIDATE and TYPE_CHECK.

**Definition of done:**
- `switchForSession` resolves on every path, and `restore` produces all four kinds.
- The restore-failed line matches §5 *Visible lines*.
- A typed refusal or rejection stays silent.
- TEST, VALIDATE and TYPE_CHECK clean.

**Risks specific to this stage:** `<cause>` is the engine's rejection message, whose wording is not pinned. Tests match only its `EACCES` part.

### Stage 4 — Typed commands `/cc-model`, `/cc-effort`, `/cc-clear`
**Goal:** the plugin registers the three commands at `session.start` and serves them from `command.run` hooks with the design's replies, under both account types.
**Design references:** §3 R1 (commands), R10; §5 *Architecture* (`typed.ts`, `register.ts` rows); §5 *Interfaces* (*Typed commands* and the reply table; *Visible lines*: registration failure); §5 *Control flow* (typed `/cc-model sonnet`); §5 *Testing strategy* (`tests/cc.test.ts`, `tests/register.test.ts`).
**Touches:** modify `hooks/typed.ts`, `hooks/register.ts`, `tests/fixture.ts`, `tests/cc.test.ts`; create `tests/register.test.ts`.

**Steps (TDD):**
1. Write tests.
   - `tests/fixture.ts`: the fixture answers `session.start` with `(_, e) => ({ cwd: e.cwd })`. It answers `command.register` by recording each spec in `seen.registered`, or with `{ deny: 'blocked' }` for the name in a new `denyRegister?: string` option. It exports `typed($, name, args)`, which calls `$.command.run({ command: name, args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })`.
   - `tests/cc.test.ts`, command-path twins: run every test that exercises a `cc-*` action once per path. That is the 13 from 0.1.1 plus Stage 3's three. Use `for (const via of ['skill', 'command'] as const)`, suffix each title ` (via ${via})`, and call a local `run($, via, name, args)` that dispatches to `skill()` or `typed()`. The three tests that exercise no action stay single: the switch the plugin did not start, and the two pass-through skills.
   - `tests/cc.test.ts`, reply texts: one command-path test per row of §5's *Typed commands* reply table, asserting the exact text. `/cc-model` → `Model: claude-opus-5-5\nUsage: /cc-model <model>: an alias (opus, sonnet, haiku, …) or a full model id`. `/cc-clear` with a two-line action → `Clearing the context, then running: <first line>.`.
   - `tests/register.test.ts` (new; sibling `tests/cc.test.ts`): after `$.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })` resolves `{ cwd: '/w' }`, `seen.registered` holds three specs. They are `cc-model` with `argumentHint: '<model>'`, `cc-effort` with `'<low|medium|high|xhigh|max|auto>'` and `cc-clear` with `'[prompt | /command args]'`, none with an `immediate` key. With `denyRegister: 'cc-effort'`, the logs hold one line matching `/^cc: could not register \/cc-effort: .*blocked/`, the other two still register, and `session.start` still resolves.

   Expected initial failure: each command-path twin gets `seen.ran` `['/cc-model sonnet']` instead of `['/model sonnet']`. No plugin hook serves `/cc-model`, so the test's own `command.run` hook answers it. The reply-text tests receive the test hook's text, and the register test gets `seen.registered` `[]`.
2. Run the tests and confirm those failures.
3. Implement.
   - `hooks/typed.ts`: `startTyped` takes `via: 'skill' | 'command'`. It trims the request, and on `'command'` returns the reply table's texts, using `displayCommand` from `./request` for `/cc-clear <action>`. The skill path keeps 0.1.1's replies. `clearThen` splits `/name args` with `splitCommand` from `./request` in place of its own regex. For a trimmed action the result is identical.
   - `hooks/register.ts`: the `session.start` hook registers the three commands. Each takes as its `description` the first sentence of the matching `SKILL.md` description and the argument hint above, with no `immediate`. Each registration has its own try/catch that logs `cc: could not register /<name>: <message>`. The hook then returns `next(e)`.
   - One `command.run` hook per name (matcher `{ command: '<name>' }`) returns `{ text: await startTyped($, name, e.args, 'command') }`.
4. Run the tests and confirm they pass. Run TEST for the whole suite, then VALIDATE (its `hooks:` line now lists `session.start` and the three `command.run{command=…}` hooks; no `not type-checked`) and TYPE_CHECK.

**Definition of done:**
- Both paths pass every action test.
- The reply table is pinned by tests, and registration and registration failure are tested.
- Skills still work on the skill path.
- TEST, VALIDATE and TYPE_CHECK clean.

**Risks specific to this stage:** None beyond the design's §7 command-name collision, which acceptance criterion 8 checks.

### Stage 5 — The relaunch tool `mcp__cc__relaunch`
**Goal:** a deferred plugin tool that validates, queues one relaunch at a time, acknowledges in the same turn, and runs clear → model → effort → command once the turn ends, with every failure line the design specifies.
**Design references:** §3 R1 (tool), R2–R9, R12; §5 *Architecture* (`relaunch.ts`, `register.ts` rows); §5 *Data model*; §5 *Interfaces* (tool spec, *`parseRelaunch` rules*, *Command-list check*, *Result*, *Visible lines*); §5 *Cross-project contract*; §5 *Control flow* (happy path, command only, own command); §5 *Failure and edge cases*; §5 *Security*; §5 *Testing strategy* (`tests/relaunch.test.ts`, `tests/register.test.ts`).
**Touches:** create `hooks/relaunch.ts`, `types/cc.d.ts`, `tests/relaunch.test.ts`; modify `hooks/register.ts`, `tests/fixture.ts`, `tests/register.test.ts`.

**Steps (TDD):**
1. Write tests.
   - `types/cc.d.ts`, so tests and hook type-check the tool's name: `export {}` plus `declare module 'claude-code' { interface McpToolInputs { mcp__cc__relaunch: { command?: unknown; model?: unknown; effort?: unknown } } }`. Without it TYPE_CHECK reports TS2322 on `'mcp__cc__relaunch'`, and VALIDATE's type check stops at its 2048 MiB limit (`not type-checked`). Both were probed.
   - `tests/fixture.ts` gains four things:
     - It answers `tool.register` by recording each spec in `seen.tools`. `denyRegister` also matches `relaunch`.
     - A `commands?: string[]` option: when it is given, `command.list` answers those names as `{ name, description: '', source: 'plugin' }`. When it is left out, `command.list` is not answered, so `$.command.list()` rejects.
     - `fs.read` paths are recorded in `seen.reads`.
     - It exports `relaunch($, input)`, which calls `$.tool.call({ tool: 'mcp__cc__relaunch', ...input })` and returns `{ text, isError }` from the result.
   - `tests/relaunch.test.ts` (sibling `tests/cc.test.ts`). Each case uses `mock.clock` and `clock.settle()`, and the fixture's `command.run` hook records `ran` and simulates the built-ins' saves:
     1. `{ model: 'opus', effort: 'xhigh', command: '/dev:feature-plan v3 from=feature-design' }` with `commands: ['dev:feature-plan']` gives `isError: false` and the text `cc: queued relaunch — clear, model opus, effort xhigh, then /dev:feature-plan v3 from=feature-design`.
     2. After settle, `seen.ran` is `['/clear', '/model opus', '/effort xhigh', '/dev:feature-plan v3 from=feature-design']`. The settings file equals its starting content, and the logs carry the two `for this session only` lines.
     3. Command only (`/dev:feature-design v3 from=feature-storm`) runs `['/clear', '/dev:feature-design v3 from=feature-storm']`, and `seen.reads` stays `[]`.
     4. A multi-line command's `e.args` arrives exactly as sent.
     5. A second call before settle → `cc: refused — a relaunch is already queued`, and only the first runs. A third call after settle is queued.
     6. Two calls started together (`Promise.all`, `commands` answered): exactly one result is queued and the other is the R3.2 refusal.
     7. An `agentId: 'a1'` call → `cc: refused — main session only`, with `seen.ran` `[]` after settle.
     8. R3 order: an `agentId` call with an invalid command → `main session only`. A call with an invalid command while one is queued → `a relaunch is already queued`.
     9. `commands: ['dev:feature-plan']`, command `/nope` → `cc: refused — unknown command /nope`, with `seen.ran` `[]`. `/DEV:Feature-Plan v3` is queued, because names match case-insensitively.
     10. `commands` left out (`$.command.list()` rejects): the call is queued and the command runs.
     11. The test's hook passes `clear` to `next(e)`. Nothing further runs, and the log holds `cc: relaunch abandoned — the clear failed (<message>). Run it yourself: /dev:feature-plan v3 from=feature-design`. The next call is queued, because the flag was cleared.
     12. The model is refused (`Model 'nope' not found`): `/effort` and the command still run, and the log holds `cc: model nope was refused: Model 'nope' not found.`.
     13. `writeDenied: 'EACCES'` with a model switch: the log holds the restore-failed line and the command still runs.
     14. An own command, `/cc-effort high`, runs `['/clear', '/effort high']` with the settings unchanged. `/cc:cc-model sonnet` runs `['/clear', '/model sonnet']`. Neither is checked against the command list.
     15. A warm-cache `PreModelSwitch` (`{ ...preModelSwitch(true), requested_model: 'opus' }`) raised during the relaunch's `/model opus` is answered `allow`.
     16. The test's hook passes the final command to `next(e)`: the log holds `cc: could not run /dev:feature-plan v3 from=feature-design — <message>.`, and the next call is queued.
     17. A 200-character single-line command: the queued text and the could-not-run line both show its first 119 characters plus `…`.
   - `tests/register.test.ts` additions:
     - `seen.tools` holds one spec: `name: 'relaunch'`, the §5 description text and the §5 `inputSchema` (`type: 'object'` plus the three described string properties, no `required`, `enum` or `additionalProperties`), with no `isDeferred` key.
     - With `denyRegister: 'relaunch'`, the logs hold `cc: could not register mcp__cc__relaunch: …blocked…`, the three commands still register, and `session.start` resolves.

   Expected initial failure: every `relaunch(...)` call rejects with `HooksError: no implementation for tool.call`, because no plugin hook serves the tool. The register additions get `seen.tools` `[]`.
2. Run the tests and confirm those failures.
3. Implement.
   - `hooks/relaunch.ts` owns `relaunchQueued`. `answerRelaunch($, e)` runs these checks in order:
     1. `e.agentId` set → R3.1.
     2. Flag set → R3.2.
     3. `parseRelaunch(e)` → R3.3–R3.6.
     4. The command-list check, unless `isOwn(name)`: a case-insensitive match against `$.command.list()` names, skipped when the list rejects, R3.7 on a miss.
     5. A re-check of the flag after that `await` → R3.2.

     It then sets the flag, calls `later($, () => runRelaunch($, plan))` and returns `queuedLine(plan)`.
   - `runRelaunch($, plan)` runs these steps. The whole body is in a try/catch that logs the unexpected-failure line, with a `finally` that clears the flag.
     1. `$.command.run({ command: 'clear' })`. On rejection, log the abandon line and return.
     2. For `model`, then `effort`, when given: `switchForSession`, then the refused line when `!applied`, then `reportSwitch`.
     3. `runOwn($, bare name, args)` when `isOwn`, else `$.command.run({ command: name, args })`. A rejection logs the could-not-run line.

     Every line names the command through `displayCommand`.
   - `hooks/register.ts`: `session.start` registers the tool first (`name: 'relaunch'`, the §5 description and `inputSchema`, no `isDeferred`), in its own try/catch that logs `cc: could not register mcp__cc__relaunch: <message>`, then the three commands. Add a `tool.call` hook with matcher `{ tool: 'mcp__cc__relaunch' }`. It returns `{ result: { content: [{ type: 'text', text }], isError: !text.startsWith('cc: queued') } }`, with `text` from `answerRelaunch`.
4. Run the tests and confirm they pass. Run TEST for the whole suite, then VALIDATE (no `not type-checked`, no `TS` line; `hooks:` lists `tool.call{tool=mcp__cc__relaunch}`) and TYPE_CHECK.

**Definition of done:**
- All 17 relaunch cases and both registration additions pass, with the earlier suites green.
- The tool's result, refusal lines and visible lines match §5 word for word.
- `relaunchQueued` is cleared on every exit of `runRelaunch`.
- TEST, VALIDATE and TYPE_CHECK clean.

**Risks specific to this stage:** this is the largest stage. It is kept whole because a tool that acknowledges `cc: queued` but never runs must not exist between stages. Splitting acceptance from execution would create exactly that state.

### Stage 6 — Model-only skills with a fallback line
**Goal:** the three skills leave the person's typeahead and tell the model what to do where their hook does not run.
**Category:** Characterization / guard test. The guard test is green before and after the `SKILL.md` edits it protects. It guards against a regression where a line above `Request:` leaks into the parsed request, which a change of `requestOf` to first-line matching would cause. The skill edits themselves are config-only.
**Design references:** §3 R11; §5 *Architecture* (the skills paragraph); §5 *Control flow* (model-invoked skill under Max); §5 *Testing strategy* (`tests/cc.test.ts`, the fallback-line test).
**Touches:** modify `skills/cc-model/SKILL.md`, `skills/cc-effort/SKILL.md`, `skills/cc-clear/SKILL.md`, `tests/cc.test.ts`.

**Steps:**
1. Write the guard test: `tests/cc.test.ts` → `'a skill body with the fallback line above Request: parses the request unchanged'`. For each of the three skills it calls `$.skill.prompt({ skill: 'cc:<name>', text: '<that skill's fallback line>\n\nRequest: <args>', source: 'plugin', pluginName: 'cc' })`, using `sonnet`, `high` and `/review 12`. After settle it asserts the replies (`Switching this session's model to sonnet…` and so on) and `seen.ran` `['/model sonnet', '/effort high', '/clear', '/review 12']`.
2. Run TEST and confirm the guard is green, because `requestOf` already reads only what follows `Request:`.
3. Edit each `SKILL.md`. Add `user-invocable: false` to the frontmatter and keep `name`, `description` and `argument-hint`. Add the fallback line on its own line above `Request: $ARGUMENTS`:
   - `skills/cc-model/SKILL.md`: "If this is all you received, the cc plugin's hooks did not run in this session: tell the person to type `/cc-model <model>` themselves and change nothing."
   - `skills/cc-effort/SKILL.md`: the same line with `/cc-effort <low|medium|high|xhigh|max|auto>`.
   - `skills/cc-clear/SKILL.md`: the same line with `/cc-clear [prompt | /command args]`.
4. Run TEST and confirm the guard and the whole suite stay green. Run VALIDATE (`✔ Validation passed`, `skills: cc:cc-…` still provided). Run `grep -c '^user-invocable: false$' skills/*/SKILL.md` and confirm it reports 1 for each file.

**Definition of done:**
- All three skills are `user-invocable: false` with the exact fallback line above `Request: $ARGUMENTS`.
- The guard test passes, and TEST and VALIDATE are clean.

**Risks specific to this stage:** the model-only behaviour under Max (skills absent from the typeahead, still model-invocable) is an engine fact no host test can see. Acceptance criterion 8 covers it.

### Stage 7 — README and manifest description
**Goal:** the README and the manifest describe 0.2.0: the typed commands, the relaunch tool, the Team behaviour and the verified CLI release.
**Category:** Non-TDD (config-only). It is documentation; nothing in it is host-assertable.
**Design references:** §5 *Compatibility / migration*; §5 *Cross-project contract*; §7 risks *A typed `/cc-model` under Team shows the cache dialog* and *A mod cannot write the settings file under the Team default*; §9 steps 2 and 4.
**Touches:** modify `README.md`, `.claude-plugin/plugin.json` (`description` only).

**Steps:**
1. Update `README.md`:
   - Replace the skills table and examples with `/cc-model <model>`, `/cc-effort <level>` and `/cc-clear [action]`. No `/cc:cc-*` forms remain.
   - Add a *Relaunch tool* section: `mcp__cc__relaunch`, deferred behind ToolSearch, main session only, one relaunch at a time, its three inputs, the `cc: queued` and seven `cc: refused — …` results, and an unknown command refused before anything is cleared.
   - Rewrite *How*:
     - Commands are served by the plugin's `command.run` hooks.
     - Skills are model-only and carry a fallback line.
     - Under a Team organisation the skills are inert while the commands and the tool work, and a typed `/cc-model` on a warm conversation shows the cache dialog.
     - The session-only restore stays, with its visible line when restoring fails.
   - Add the `session-control` activation line from §9 step 4.
   - Change "Built and tested on Claude Code 2.1.322" to 2.1.332.
2. Update `.claude-plugin/plugin.json`: its `description` names the three commands and the relaunch tool. `version` stays `0.1.1` for the release step.
3. Verify: VALIDATE (`✔ Validation passed`, no new README or LICENSE problem), TEST unchanged, and `grep -n '/cc:cc-' README.md` → no match.

**Definition of done:**
- The README documents every command, the tool and both account types.
- The manifest description is updated and the version is untouched.
- VALIDATE and TEST clean.

**Risks specific to this stage:** None.

## Cross-cutting concerns

- **Security**
  - The tool is reachable only from Stage 5. That stage registers it and also lands its subagent refusal (R3.1) and its one-at-a-time flag (R9), so the tool is never reachable without its guards.
  - Tool input reaches only `$.command.run` as a command name and arguments. It never reaches a shell, and no path is built from it.
  - Settings writes stay limited to restoring the changed `SAVED_KEYS` (Stages 1 and 3).
  - The command text is never persisted. Every visible line shows at most its first 120 characters (Stage 2's `displayCommand`, used by Stage 5).
- **Performance**
  - Each relaunch call costs one `$.command.list()`; own names skip it.
  - The tool stays deferred (no `isDeferred` key, pinned by Stage 5's register test), so it adds nothing to the prompt.
- **Observability**
  - Every non-happy outcome prints one `cc:`-prefixed transcript line through `$.ui.log`: Stage 3 for restore failure, Stage 4 for command registration, Stage 5 for the relaunch lines and the tool's registration.
  - The model sees only the tool's result.
- **Compatibility / migration**
  - Stage 1 preserves 0.1.1 exactly.
  - The skills stay user-invocable until Stage 6, which lands only after Stage 4 has registered the typed commands. A person is never without a typed route.
  - `hooks.json` is unchanged throughout. The version bump to 0.2.0 belongs to the release (§9 step 2).

## Verification

Once all stages are in:

1. TEST: every suite green. That is `tests/cc.test.ts` (both paths, reply table, fallback guard), `tests/request.test.ts`, `tests/relaunch.test.ts` and `tests/register.test.ts`.
2. VALIDATE: `✔ Validation passed`, with no `not type-checked` and no `TS` line.
3. TYPE_CHECK: exit 0.
4. Hands-on acceptance (§5 *Testing strategy*), by the person, once under the Max profile and once under the Team profile on Claude Code 2.1.332:
   - the brief's eight acceptance criteria;
   - two relaunches in a row, with the tool still listed after a `/clear`;
   - an unknown command refused before anything is cleared.

   Acceptance criterion 5 under Team decides whether the §7 settings-write risk needs a follow-up.
5. Release 0.2.0, then activate through `/dev:skill-customize session-control` per §9 step 4.

## Risks and open issues

- **VALIDATE passes while not type-checking.** Its exit code stays 0 when the type check fails or runs out of memory. *Mitigation:* the gate rule in *Development strategy* reads the output, not the exit code.
- **The vendored MCP type root could one day declare `mcp__cc__relaunch` itself.** `.claude-plugin/types/claude-code-mcp` is rewritten by the engine. If it ever lists the plugin's own tool, `types/cc.d.ts` would clash with it (TS2717). *Mitigation:* make the hand-written declaration's field types match the engine's on that day, or delete it if the engine's covers the name for VALIDATE as well. TYPE_CHECK reports the clash at once.
- **Parallel worktrees lack `.claude-plugin/types/`.** TYPE_CHECK then fails, though TEST and VALIDATE pass. *Mitigation:* provision by copying the directory from the main tree. VALIDATE remains the portable type gate.
- **Mocked-engine fidelity.** Three engine facts are mocked or unprobed: the real `$.command.list()` names for plugin skills (`dev:feature-plan`), the result mapping for a served `McpToolResult`, and whether a plugin-origin command carries the typed command tag. *Mitigation:* the hands-on acceptance criteria 1, 2 and 8 under both profiles.
- **Stage 5 size.** It is the largest stage, with 17 cases. *Mitigation:* the cases follow §5's failure table one for one, and they reuse the Stage 4 fixture without adding hooks per test.

## Planning decisions taken

1. **Stage order.** The refactor comes first, so the 16 existing tests guard every later stage. Then the parser and the switch outcomes run in parallel, then the typed commands, the tool, the model-only skills, and the README.
2. **Shared fixture.** `tests/fixture.ts` is a plain module holding the `engine()` fixture hoisted from `tests/cc.test.ts`, with an options object (`writeDenied`, `denyRegister`, `commands`). Three new test files need the fixture, and the kit refuses a second test hook on one event (`registered twice`), so behaviour varies by option rather than by extra hooks.
3. **`types/cc.d.ts` declares the tool's input in `McpToolInputs`.** Without it, TYPE_CHECK fails (TS2322) and VALIDATE's type check runs past its 2048 MiB limit; both were probed. `tsconfig` already includes `types/`.
4. **Command-path twins** parameterise every action test over `via: 'skill' | 'command'`. The three tests that exercise no plugin action stay single.
5. **Command `description`s** for `$.command.register` reuse the first sentence of each skill's `description`, since §5 leaves the typeahead text unspecified.
6. **`relaunchQueued` is re-checked after awaiting `$.command.list()`.** Two calls in one turn interleave across that `await` (probed). Without the re-check, both could queue, against R9.
7. **On a failed restore, `reportSwitch` prints the restore-failed line in place of the success line.** The success line says "saved default unchanged", which would then be false. R6 asks for one line.
8. **Display caps.** A capped first line or value keeps 119 characters plus `…`, so a visible line never shows more than 120 (R12). A key the built-in removed shows as `absent` in the restore-failed line.
9. **The 120-character cap lives twice**, in `request.ts` and as a local in `switch.ts`. §5's dependency table has `switch.ts` depend only on `settings.ts`.
10. **Stage 1 keeps 0.1.1's error propagation**, so it stays behaviour-preserving. A rejected write or run still reaches `later`'s `failed:` line until Stage 3 changes it.
11. **`clearThen` adopts `splitCommand` in Stage 4.** It gives identical results for the already-trimmed action.
12. **The version bump to 0.2.0 is left to the release step.** By repo convention, a `Release v<x>` commit changes `plugin.json`'s `version` (commit `66df39a`). Stage 7 changes only the `description`.
13. **Design correction (§4, fact).** The validator reports a `.ts`-suffixed import's TS5097 as a warning and exits 0. It does not fail. Corrected in place.
14. **Design correction (§5 *`parseRelaunch` rules*, internal contradiction).** Rule 2's prose said leading newlines of the arguments are kept, while its regex consumes all whitespace between the name and the arguments. Of the two readings, "leading newlines kept" and "separator excluded", the regex is the more operational and wins. The prose now says newlines inside the arguments are kept and the separating whitespace is not part of them. R4 ("arguments intact, including multi-line ones") holds under both readings.

## Deviations from the design

None — plan matches design v1 exactly.

## Execution schedule

Batches run in order; a batch starts only when the previous one has fully landed. Stages inside a *parallel* batch are independent and may be built concurrently; a *serial* batch holds one stage. `/feature-implement` follows this table and demotes any batch it cannot verify to serial.

| Batch | Stages | Mode | Why this mode |
| --- | --- | --- | --- |
| 1 | Stage 1 | serial | Category exclusion: a behaviour-preserving refactor of shared code. Every later stage builds on its modules and fixture. |
| 2 | Stage 2, Stage 3 | parallel | **Disjoint files:** `hooks/request.ts` and `tests/request.test.ts` against `hooks/settings.ts`, `hooks/switch.ts`, `tests/cc.test.ts` and `tests/fixture.ts`. **No symbol or string-keyed dependency:** `switch.ts` does not import `request.ts` (§5 dependency table), and neither declares a name the other declares. **No shared registration point:** tests are auto-discovered and `hooks.json` is untouched. **Same base state:** both are green against Stage 1 alone. **Category exclusions:** none applies. **Security ordering:** neither registers anything reachable. **No shared test resource:** an in-memory mocked engine; two concurrent TEST runs passed. |
| 3 | Stage 4 | serial | Consumes Stage 2's `displayCommand` and `splitCommand`, and edits `tests/cc.test.ts` and `tests/fixture.ts`, which Stage 3 also edits. |
| 4 | Stage 5 | serial | Consumes Stage 4's `session.start` hook and fixture, Stage 2's parser and Stage 3's switch outcomes. |
| 5 | Stage 6, Stage 7 | parallel | **Disjoint files:** `skills/*/SKILL.md` and `tests/cc.test.ts` against `README.md` and `.claude-plugin/plugin.json`. **No symbol or string-keyed dependency:** the README documents names and registers none. **No shared registration point.** **Same base state:** both are green against Stage 5. **Category exclusions:** none applies, since config-only and docs are not excluded. **Security ordering:** no protection is involved. **No shared test resource:** Stage 7 runs no tests of its own. |

**Critical path:** Stage 1 → Stage 3 → Stage 4 → Stage 5 → Stage 6 (5 of 7 stages).

## Deviations from plan

- **Stage 1, *Definition of done*.** The plan had `hooks/register.ts` importing `./jobs`, `./settings`, `./switch` and `./typed`. Its wiring uses only `acceptOwnSwitch` (`./switch`) and `isOwn`, `requestOf`, `startTyped` (`./typed`), so it imports those two; `jobs.ts` and `settings.ts` are reached through them. Importing the other two unused would be dead code. Stage 5 adds `./relaunch`.
- **Stage 3, tests.** A fourth test, `'/cc-model restores the saved default when its run is rejected after the built-in saved'`, pins that the restore still runs on a rejected run. It also settles the conflict between step 3's "a rejected run returns `applied: false`" and "`applied` is true whenever the restore is `restored` or `failed`": the second wins, because a run can reject after the built-in saved. With nothing saved, a rejected run stays `applied: false` and silent. Stage 4's command-path twins therefore cover 13 + 4 action tests.
- **Stage 3, test 2** also covers the `absent` rendering and the multi-key join. **Test 3** also asserts `pendingSwitch` is cleared after a rejected run.
- **Stage 4, `command.run` wiring.** One hook with the any-of matcher `{ command: ['cc-model', 'cc-effort', 'cc-clear'] }` reads `e.command`, in place of one hook per name. A loop over a variable matcher leaves VALIDATE's `hooks:` line at `command.run{command=?}`; the literal matcher lists the three names with one handler. VALIDATE also lists it as a gating hook without `.catch`, which is informational: a hook that throws is skipped and the engine reports the run unanswered.
- **Stage 4, twins.** `'/cc-model reports nothing when the built-in refuses the model'` and `'a model switch during /cc-effort keeps the engine confirmation'` now record and assert the built-in run (`['/model nope']`, `['/effort low']`). Without it both passed on the command path before any plugin hook served the command, because the test's own hook answered `/cc-model` and `/cc-effort`. The `/cc-model <model>` reply row passes ` sonnet ` to pin that the command path trims its arguments.
- **Stage 4, registration line.** Its `<message>` is the third copy of `error instanceof Error ? error.message : String(error)`. Stage 5 hoists `messageOf` into `hooks/jobs.ts` and replaces this copy too.
- **Stage 5, `messageOf`.** `hooks/jobs.ts` exports `messageOf(error: unknown): string`, used by `settings.ts`, `switch.ts`, `register.ts` and `relaunch.ts` in place of four copies of the expression. `hooks/jobs.ts`, `hooks/settings.ts` and `hooks/switch.ts` join Stage 5's *Touches*. This makes `settings.ts` and `switch.ts` depend on `jobs.ts`, which design §5's dependency table does not list (it has `settings.ts` depending on nothing and `switch.ts` on `settings.ts` only).
- **Stage 5, tests.** Two cases beyond the plan's 17. A relaunch whose `/model` run rejects logs `cc: model opus was refused: <rejection message>.` and still runs the effort and the command (design §5 *Failure and edge cases*, the built-in-refuses row). A `$.session.model()` that rejects inside `reportSwitch` logs the unexpected-failure line `cc: relaunch failed (<message>); it was meant to run: <displayCommand>` and frees the next call (the *Anything thrown inside `runRelaunch`* row); `tests/fixture.ts` gains a `modelDenied` option for it. The built-in stand-ins (`/model`, `/effort`, `reject`, `warm`) are a `start()` helper local to `tests/relaunch.test.ts`, because `tests/cc.test.ts` hooks `command.run` per test and a fixture-level hook would collide with it.
- **Stage 5, registration.** Each registration catches with `.catch(failed(<what>))` on its promise rather than a `try`/`catch` block; the behaviour is the plan's.
