# Relaunch Tool — Design v1

**Status:** Draft
**Date:** 2026-11-26

## 1. Summary

The `cc` plugin gains one model-callable tool, `mcp__cc__relaunch`, that queues a relaunch: once the calling turn ends it clears the conversation, optionally switches this session's model and effort, then runs a slash command as if the person typed it. It is the tool dev-skills' `session-control` helper calls to run each feature-chain stage on its declared session and to hand over between stages in a cleared conversation. The same release moves the person's typed commands (`/cc-model`, `/cc-effort`, `/cc-clear`) onto commands the plugin registers itself, because the 0.1.1 skills do nothing under a Claude Team organisation's security default. The skills stay, model-only.

## 2. Goals and non-goals

- **Goals:**
  - A relaunch tool that queues, acknowledges in the same turn, and runs unattended under both a Claude Max account and a Claude Team organisation.
  - The saved default model and effort for new sessions are unchanged by a relaunch, or a visible line says what changed.
  - Typed `/cc-model`, `/cc-effort` and `/cc-clear` work under both account types.
  - No relaunch ever leaves the person with a cleared conversation and no line naming what was meant to run.
- **Non-goals:**
  - Any change to dev-skills. Its `session-control` helper already calls the tool and falls back when it is absent; activating it is a user configuration step (§9), not work in that repo.
  - A typed equivalent of the tool (`/cc-relaunch`). Declined in Step 4: the tool covers chain handovers, including the ones `session-control` asks the person about.
  - A session-only model switch that avoids the built-in `/model` and `/effort` commands. None exists in the engine API (§4).
  - Suppressing the "Switch model?" cache dialog for a typed `/cc-model` under Team (§7).

## 3. Requirements

1. **R1 — Registration.** At `session.start` the plugin registers a tool with short name `relaunch` (model-visible as `mcp__cc__relaunch`), left deferred behind ToolSearch, and the commands `cc-model`, `cc-effort` and `cc-clear`. A failed registration prints one visible line naming what failed; the session continues.
2. **R2 — Acknowledgement.** A valid call returns, in the same turn, a result whose first line starts with `cc: queued`.
3. **R3 — Refusals.** An invalid call queues nothing and returns a result whose first line is exactly one of these, checked in this order:
   1. `cc: refused — main session only` (the call came from a subagent, teammate or workflow agent)
   2. `cc: refused — a relaunch is already queued`
   3. `cc: refused — command is required`
   4. `cc: refused — command must start with /`
   5. `cc: refused — effort must be one of low, medium, high, xhigh, max`
   6. `cc: refused — model must be a model alias or id`
   7. `cc: refused — unknown command /<name>`
4. **R4 — Execution.** After the calling turn ends, with no interaction: clear the conversation; switch the model when `model` was given; set the effort when `effort` was given; run `command` as if typed, its arguments intact, including multi-line ones.
5. **R5 — No dialog.** No step of a relaunch raises a confirmation dialog, including the cache-rebuild one on a warm conversation.
6. **R6 — Session only.** After a relaunch, the `model`, `effortLevel` and `modelSettings` keys of the user settings file read as they did before it, unless restoring failed, in which case one visible line names each changed key and its new value.
7. **R7 — Partial failure.** A model or effort the built-in command refuses does not stop the relaunch: the clear and the command still run, and one visible line names what was refused.
8. **R8 — Abandon line.** When the clear fails, the command does not run, and one visible line says the relaunch was abandoned and names the command. When the command cannot be run, one visible line names it.
9. **R9 — One at a time.** While a relaunch is queued or running, every further call is refused (R3.2). The flag clears when the relaunch finishes, whatever its outcome, so the next stage can relaunch again.
10. **R10 — Typed commands.** `/cc-model`, `/cc-effort` and `/cc-clear`, served by the plugin's own `command.run` hooks, behave as the 0.1.1 skills do, under both account types.
11. **R11 — Model-only skills.** The three skills become `user-invocable: false`. Under Max they keep working when the model invokes them. Where their hook does not run, their body tells the model to ask the person to type the matching command and to change nothing.
12. **R12 — No data kept.** The command text is passed to the command and written nowhere. Visible lines name a command by its first line, capped at 120 characters.

## 4. Background and context

- **Source of this feature.** dev-skills' v3 design brief for this project (`brief-v3-cc-plugin.md`, 2026-11-10), carried here by the user. Its contract is restated in §5 *Cross-project contract*, with the two refusal reasons this design adds.
- **What 0.1.1 does** (`hooks/register.ts`):
  - Three skills whose body is `Request: $ARGUMENTS`. A `skill.prompt` hook (`hooks/register.ts:128`, guarded to this plugin at `:130`) reads the request (`requestOf`, `:107`) and defers the work through `later()` (`:25`), a `$.clock.after(0)` onto one promise queue (`:14`).
  - `switchForSession` (`:61`) snapshots the settings file (`settingsPath` `:31`, `readSettings` `:38`), runs the built-in `/model` or `/effort`, and restores the changed `SAVED_KEYS` (`:7`) with `restoreSaved` (`:48`). It recognises a successful switch by the built-in's text (`CONFIRMED`, `:21`).
  - A `classic.PreModelSwitch` hook (`:114`) accepts the cache confirmation for the plugin's own switch only, tracked by `pendingSwitch` (`:18`).
  - `clearThen` (`:82`) clears, then submits plain text as the person's prompt or runs a command. It handles the plugin's own names in-process (`:100`), because they are skills, not commands.
- **Why 0.1.1 cannot serve the chain** (brief, measured on Claude Code 2.1.322):
  - Under the Team profile, the built-in security default bypasses this plugin's `skill.prompt` and `classic.PreModelSwitch` hooks, so the skills return their raw body.
  - A context line attached to a `Skill` call's result does not reach the model there, so a skill cannot acknowledge.
  - A throwaway mod showed what does work under Team: `tool.call` hooks; a deferred `$.command.run` chain of clear, model, effort and a plugin skill command; a command the mod registered and served; a tool it registered, called without a permission prompt in auto mode, with its result read verbatim.
- **Engine API, grounded in `.claude-plugin/types/claude-code/index.d.ts`:**
  - `$.tool.register(ToolSpec)` declares `mcp__<plugin>__<name>`. It is served by a `tool.call` hook, rejects until the session binds, and is registered from `session.start`, which fires before the first prompt and never on `/clear`. `isDeferred` left out places it behind ToolSearch.
  - A `tool.call` event carries `agentId` only inside a subagent's, teammate's or workflow agent's loop (`AgentLoop`).
  - A hook answers with `{ result }`. A plugin tool's result is an `McpToolResult`: `content` blocks plus `isError`.
  - `$.command.register(CommandSpec)` declares `/<name>`, served by a `command.run` hook, and refuses a built-in's name.
  - `$.command.run` runs a command as if typed, once the session is idle. It rejects an unknown name, and a call made inside a hook the turn waits on. That is why every switch is deferred.
  - `$.command.list()` returns the runnable commands by `name`, with no aliases.
  - `$.ui.log(text)` appends a dim transcript line that is not sent to the model.
  - There is no session-only model or effort setter: `$.session` has `model()` but no setter, and the `/config` rows document no model or effort key.
  - The only model-switch hook is `classic.PreModelSwitch`.
- **Probed in this design (scratch copy, `claude plugin test` / `claude plugin validate`):** extensionless sibling imports (`import { x } from './y'`) load in the test engine and validate clean, and a test file can import a pure module directly. A `.ts` extension in the path draws TS5097 from the validator's type check, reported as a warning (the command still exits 0). The existing 16 tests pass.
- **CLI version.** The brief measured 2.1.322; this session runs 2.1.332, and the vendored types are dated 2026-10-29.
- **Not tested anywhere:** whether a mod may write the settings file under the Team default. The brief's probe was blocked by the auto-mode classifier.

## 5. Design

### Architecture / components

Seven modules under `hooks/`. `hooks.json` keeps `{ "modules": ["./register.ts"] }`, and the rest are imported with extensionless relative paths. In-memory state lives in exactly one module each, as ES-module singletons.

| Module | Responsibility | Public interface | Depends on |
|---|---|---|---|
| `request.ts` | Pure parsing and validation of a relaunch call; command splitting; display helpers. No `$`. | `EFFORTS`; `parseRelaunch(input: Record<string, unknown>): { plan: RelaunchPlan } \| { refusal: string }`; `splitCommand(text: string): { name: string; args: string }`; `displayCommand(text: string): string` (first line, 120-char cap with `…`); `queuedLine(plan): string` | — |
| `jobs.ts` | The one deferred-work queue. | `later($, work: () => Promise<void>): void` — unchanged from 0.1.1 | — |
| `settings.ts` | Settings file snapshot and restore. | `snapshot($): Promise<{ path; before: Settings \| undefined }>`; `restore($, snap): Promise<RestoreOutcome>` where `RestoreOutcome = { kind: 'unchanged' } \| { kind: 'restored' } \| { kind: 'invalid'; path } \| { kind: 'failed'; changed: Record<string, unknown>; cause: string }` | — |
| `switch.ts` | One session-scoped switch through the built-in, plus the cache-confirmation acceptance. Owns `pendingSwitch`. | `switchForSession($, command: 'model' \| 'effort', value): Promise<SwitchOutcome>` where `SwitchOutcome = { applied: boolean; output: string; restore: RestoreOutcome; cacheUsd?: number }`. It never throws on a rejected built-in run: that is `applied: false` with the rejection message as `output`. `pendingSwitch` is cleared in a `finally`, as in 0.1.1. `applied` is true when the restore found a saved change, whether it then restored it or failed to, or when the output matches `CONFIRMED`. `reportSwitch($, command, value, outcome): Promise<void>` prints the success, not-JSON and restore-failed lines (§5 *Interfaces*) and never the refused line. `acceptOwnSwitch(e, result)` is the PreModelSwitch body | `settings.ts` |
| `typed.ts` | The three person-facing actions, shared by the skill path and the command path; the own-name dispatcher. | `OWN = ['cc-model', 'cc-effort', 'cc-clear']`; `isOwn(name): boolean` (after stripping `cc:`); `startTyped($, name, request, via: 'skill' \| 'command'): Promise<string>` (returns the reply text for `via`, §5 *Interfaces*, and queues the work); `runOwn($, name, args): Promise<void>` (runs one own action now, inside a job; with empty `args`, `cc-model` and `cc-effort` log their usage line, as 0.1.1's `clearThen` does); `clearThen($, action)` | `jobs.ts`, `switch.ts`, `request.ts` |
| `relaunch.ts` | The tool's behaviour. Owns `relaunchQueued`. | `answerRelaunch($, e: { agentId?: string } & Record<string, unknown>): Promise<string>` (validates, checks state and the command list, queues, returns the result text); `runRelaunch($, plan): Promise<void>` | `request.ts`, `jobs.ts`, `switch.ts`, `typed.ts` |
| `register.ts` | Wiring only: `session.start` registration, the `tool.call`, `command.run`, `skill.prompt` and `classic.PreModelSwitch` hooks. | `register: Register` | all of the above |

`requestOf` (`hooks/register.ts:107`) moves to `typed.ts`. `CONFIRMED` (`:21`) moves to `switch.ts`. `SAVED_KEYS` (`:7`) moves to `settings.ts`.

The skills change in their files only:

- Each `skills/<name>/SKILL.md` gains `user-invocable: false` and keeps its description.
- Each body gains one line **above** `Request: $ARGUMENTS`, because `requestOf` takes everything after `Request:` to the end. The line is "If this is all you received, the cc plugin's hooks did not run in this session: tell the person to type `/<name> <args>` themselves and change nothing.", with `<name>` and `<args>` being that skill's own command and argument hint.

### Data model

There is no new storage. The one state flag, `relaunchQueued: boolean`, lives in memory in `relaunch.ts`. It is set when a call is accepted and cleared in a `finally` at the end of `runRelaunch`. The settings file is touched exactly as in 0.1.1, and only for the three `SAVED_KEYS`.

### Interfaces

**Tool spec**, registered from `session.start`:

- `name`: `relaunch`. `isDeferred`: left out (deferred).
- `description`: "Clears this conversation, optionally switches this session's model and effort, then runs a slash command as if the person typed it — all after the current turn ends. Use only when the person, or a skill's instructions, ask for a relaunch. Call it from the main session, at most once per turn, as the turn's last action. A result whose first line starts with `cc: queued` means the relaunch will happen: end your turn. Any other result means nothing was queued."
- `inputSchema`: `{ type: "object", properties: { command: { type: "string", description: "Slash command and arguments, as typed; starts with /; may span lines." }, model: { type: "string", description: "Model alias or id; absent keeps the current model." }, effort: { type: "string", description: "One of low, medium, high, xhigh, max; absent keeps the current effort." } } }`.
  - No `required`, `enum` or `additionalProperties` keys. If the engine validated the input against them, its own error would replace the contract's `cc: refused — …` lines.
  - Fields not named are ignored, which also lets optional fields be added later.

**`parseRelaunch` rules**, in order. The two session checks (R3.1, R3.2) and the command-list check (R3.7) sit in `answerRelaunch` around it.

1. `command` is not a string, or is blank after `trim()` → `command is required`.
2. The trimmed command does not match `^\/(\S+)(?:\s+([\s\S]*))?$` → `command must start with /`. Group 1 is the name and group 2 is the arguments, with only trailing whitespace trimmed. Newlines inside the arguments, blank lines and indentation included, are kept; the whitespace separating the name from the arguments is not part of them.
3. `effort` is present (not `undefined`) and not exactly one of `low`, `medium`, `high`, `xhigh`, `max` → the effort refusal. `auto` is refused here, though typed `/cc-effort` keeps accepting it.
4. `model` is present and is not a non-blank string → `model must be a model alias or id`. The value is trimmed.
5. Otherwise it returns `{ plan: { command (trimmed), name, args, model?, effort? } }`. `model` and `effort` are independent: either may come alone.

**Command-list check.**

- A name `isOwn` accepts skips the check.
- Otherwise the name must equal, case-insensitively, a `name` from `$.command.list()`, or the call is refused with `cc: refused — unknown command /<name>`.
- When `$.command.list()` rejects, the check is skipped and the call is queued; R8's line is then the backstop.

**Result.** `{ result: { content: [{ type: "text", text }], isError } }`. `isError` is `false` when queued and `true` when refused.

- The queued text is one line: `cc: queued relaunch — clear[, model <model>][, effort <effort>], then <displayCommand(command)>`.
- The refused text is the R3 line.

**Typed commands.** Registered as `cc-model` (argument hint `<model>`), `cc-effort` (`<low|medium|high|xhigh|max|auto>`) and `cc-clear` (`[prompt | /command args]`). No `immediate`, so a command typed mid-turn waits for the turn to end. Each `command.run` hook returns `{ text: await startTyped($, name, e.args, 'command') }`, and the reply texts are:

| Command | Reply |
|---|---|
| `/cc-model` | `Model: <session model>` + newline + `Usage: /cc-model <model>: an alias (opus, sonnet, haiku, …) or a full model id` |
| `/cc-model <m>` | `Switching this session's model to <m>, for this session only.` |
| `/cc-effort` | `Usage: /cc-effort <low\|medium\|high\|xhigh\|max\|auto>` |
| `/cc-effort <l>` | `Setting this session's effort to <l>, for this session only.` |
| `/cc-clear` | `Clearing the context.` |
| `/cc-clear <action>` | `Clearing the context, then running: <displayCommand(action)>.` |

The skill path keeps 0.1.1's replies, which end in "Reply in one line saying so.", because there the reply is read by the model.

**Visible lines** (`$.ui.log`, transcript). The person sees all of them; the model sees none.

- `switchForSession` success, as in 0.1.1: `<model id or effort> for this session only; saved default unchanged[; accepted the cache rebuild (~$<n>)].`
- Refused switch, printed by `runRelaunch` only: `cc: <model|effort> <value> was refused: <first line of the built-in's output, or the rejection message>.` A typed switch stays silent on a refusal, as in 0.1.1 (`tests/cc.test.ts:115`), because the built-in's own refusal is already on the person's screen.
- Restore failed: `cc: saved default changed and could not be restored (<cause>): <key> is now <JSON value>[, …].` Each value is capped at 120 characters.
- Settings not JSON, as in 0.1.1: `<path> is not valid JSON; the built-in may have saved <value> as your default.`
- Clear failed: `cc: relaunch abandoned — the clear failed (<message>). Run it yourself: <displayCommand>`
- Command could not run: `cc: could not run <displayCommand> — <message>.`
- Unexpected failure inside a relaunch: `cc: relaunch failed (<message>); it was meant to run: <displayCommand>`
- Registration failure: `cc: could not register <mcp__cc__relaunch | /cc-model | /cc-effort | /cc-clear>: <message>`

**Design language.** Not applicable — no user-visible surface. The plugin draws nothing; the engine renders its notices and command output in the engine's own style. Step 5 was skipped under the *No user-visible surface* exit, and the wording above is the whole of what the plugin decides.

### Cross-project contract

This repo owns the tool. dev-skills' `session-control` helper is its one known caller, needs no change, and gets no brief (§2). The contract below is the brief's, with two added refusal reasons. Neither changes the caller, which matches only the `cc: queued` prefix.

- **Tool.** `mcp__cc__relaunch`, in the session's tool list or loadable by one `ToolSearch` `select:mcp__cc__relaunch`.
- **Input.** `command` (string, required, starts with `/`, may span lines); `model` (string, optional, an alias or id the built-in `/model` accepts); `effort` (string, optional, one of `low`, `medium`, `high`, `xhigh`, `max`). Other fields are ignored.
- **Result.** Text. The first line starts with `cc: queued` when queued, and with `cc: refused — <reason>` otherwise, the reasons being R3's seven. Anything other than `cc: queued` means not queued.
- **Effect.** After the calling turn ends: clear; model when given; effort when given; command as if typed, carrying the typed command tag with its arguments unchanged. No dialog. The saved defaults are kept, or one visible line says what changed.
- **Limits.** One relaunch at a time (R9). No permission prompt in auto mode; a declined prompt in other modes means not queued. No retry.
- **Versioning.** The tool name and the `cc: queued` prefix are fixed. Optional input fields and refusal reasons may be added.

### Control flow

**Happy path.** `session-control` calls `{"model":"opus","effort":"xhigh","command":"/dev:feature-plan v3 from=feature-design"}`:

1. The `tool.call` hook on `mcp__cc__relaunch` calls `answerRelaunch`. The call has no `agentId` and `relaunchQueued` is false. `parseRelaunch` returns a plan, and `dev:feature-plan` is in `$.command.list()`.
2. It sets `relaunchQueued`, calls `later($, () => runRelaunch($, plan))`, and returns `cc: queued relaunch — clear, model opus, effort xhigh, then /dev:feature-plan v3 from=feature-design`.
3. The model ends its turn. The clock fires once the hook has returned, and the job waits on the queue.
4. `runRelaunch` runs `$.command.run({ command: 'clear' })`. The conversation is cleared and the prompt cache is cold, so the model switch raises no dialog under either profile.
5. It calls `switchForSession($, 'model', 'opus')`, then `reportSwitch`, which prints one line. Then the same for `'effort', 'xhigh'`.
6. `dev:feature-plan` is not one of the plugin's own names, so it runs `$.command.run({ command: 'dev:feature-plan', args: 'v3 from=feature-design' })`. The new conversation opens with that command.
7. `finally` clears `relaunchQueued`.

**Command only.** `{"command":"/dev:feature-design v3 from=feature-storm"}` → clear, then the command. No switch and no settings touch.

**Own command.** When the plan's name `isOwn`, step 6 calls `runOwn($, name, args)` in-process instead of `$.command.run`, as 0.1.1's `clearThen` does (`hooks/register.ts:100`). The engine dispatches through "every hook but the calling one", and whether a plugin's own deferred dispatch reaches its own `command.run` hook is not documented; in-process dispatch works either way.

**Typed `/cc-model sonnet`.** The `command.run` hook returns `startTyped(…, 'command')`'s reply and queues `switchForSession` plus `reportSwitch` through `later`. Under Max, the `classic.PreModelSwitch` hook accepts the dialog for this switch only, as in 0.1.1. Under Team that hook is bypassed, so on a warm conversation the built-in's dialog appears (§7).

**Model-invoked skill under Max.** `skill.prompt` → `startTyped(…, 'skill')`, which returns 0.1.1's reply text. Under Team the hook does not run, and the model reads the body's fallback line.

### Failure and edge cases

| Case | Behaviour |
|---|---|
| Subagent, teammate or workflow call (`e.agentId` set) | R3.1; nothing queued |
| Second call while one is queued or running | R3.2; the first stands |
| `command` missing, non-string or blank | R3.3 |
| `command` without a leading `/<name>` | R3.4 |
| Invalid `effort` (including `auto`) | R3.5 |
| `model` non-string or blank | R3.6 |
| Name not in the command list | R3.7; nothing cleared |
| `$.command.list()` rejects | Check skipped; queued |
| Clear rejects | Abandon line (R8); no switch, no command; flag cleared |
| Built-in refuses the model or effort, or `$.command.run` rejects for it | Refused-switch line; the remaining steps still run |
| Settings file not JSON | 0.1.1's line; nothing written |
| Restore write fails | Restore-failed line; the relaunch continues |
| Command rejects (unknown at run time, past a Stop) | Could-not-run line |
| Anything thrown inside `runRelaunch` | Unexpected-failure line naming the command; flag cleared in `finally` |
| Registration fails at `session.start` | Registration line; `next(e)` still runs; the session continues without that piece |
| A typed `/cc-clear` queued at the same time | Shares the one queue, so the jobs run in order and neither interleaves the other's settings snapshot |

### Security

- **Trust boundary.** The tool's input comes from the model and may carry text that originated with anyone. It is passed only to `$.command.run` as a command name and arguments. It never reaches a shell, and no file path is built from it.
- **Command reach.** The tool can run any command the person could type. This equals what the model can already ask the person for, and in auto mode the call needs no prompt. The description restricts its use to an explicit request. A misuse costs the conversation's context, which the person is told about in the visible lines.
- **Subagents.** Refused (R3.1), so a delegated agent cannot clear its parent's conversation.
- **Data.** No credentials are involved. The command text is not persisted; visible lines show at most its first 120 characters.
- **Settings writes.** Limited to restoring the three `SAVED_KEYS` to their pre-switch values, and only those that changed.

### Performance

At most a handful of calls per feature cycle. Each call costs one `$.command.list()` read; each relaunch costs at most four command runs, one settings read and one write per switch. Deferral keeps the tool out of the prompt; a caller pays one `ToolSearch`.

### Observability

Every non-happy outcome prints one `cc:`-prefixed transcript line. Successful switches print 0.1.1's line. Nothing goes to the model except the tool's result.

### Compatibility / migration

- `/cc:cc-model` and the other two skills leave the typeahead; the person types `/cc-model`, `/cc-effort` and `/cc-clear`. README updated.
- The model-invoked skills keep working under Max.
- The version bumps to 0.2.0: the typed names change and a capability is added.
- The design is verified on Claude Code 2.1.332, which the README states.

### Testing strategy

Tests run with `claude plugin test .` against the mocked engine (`claude-code/testing`), extending `tests/cc.test.ts`'s `engine()` fixture.

- **`tests/request.test.ts`** imports `request.ts` directly. Cases:
  - each of R3.3–R3.6 with its exact line;
  - leading and trailing whitespace on the command;
  - multi-line arguments kept intact;
  - name and argument split;
  - `model` alone, `effort` alone, both;
  - extra fields ignored;
  - `displayCommand` truncation;
  - `queuedLine` for each optional combination.
- **`tests/relaunch.test.ts`**, through `$.tool.call({ tool: 'mcp__cc__relaunch', … })`. Cases:
  - Queued result text.
  - After `clock.settle()`, the ran list is `['/clear', '/model opus', '/effort xhigh', '/dev:feature-plan v3 from=feature-design']` and the settings file is unchanged.
  - Command-only runs `['/clear', <command>]` and never reads the settings file.
  - Multi-line arguments arrive unchanged.
  - A second call before settling is refused; a call after settling is queued.
  - An `agentId` call is refused and runs nothing.
  - An unknown name is refused and runs nothing; a `$.command.list` denial still queues.
  - A clear denial runs nothing further and logs the abandon line naming the command.
  - A refused model still runs the effort and the command, and logs the refused line.
  - An `fs.write` denial logs the restore-failed line and still runs the command.
  - An own command (`/cc-effort high`) is handled in-process.
  - The warm-cache PreModelSwitch during a relaunch's model switch is answered `allow`.
- **`tests/register.test.ts`**. Cases:
  - `session.start` registers `relaunch` with no `isDeferred` key, and `cc-model`, `cc-effort`, `cc-clear`;
  - a `tool.register` denial logs the registration line and the session start still completes.
- **`tests/cc.test.ts`**. Cases:
  - the existing 16 tests keep passing on the skill path;
  - each gains a command-path twin through `$.command.run({ command: 'cc-model', … })` with the reply texts above;
  - one test feeds a skill body carrying the fallback line above `Request:` and asserts the request is parsed unchanged.

Each module's tests stub only what that module calls. `request.ts` needs no engine at all.

**Acceptance (hands-on, the person, once under each profile on 2.1.332).**

1. The brief's eight criteria.
2. Two relaunches in a row: the tool is still listed after a `/clear`.
3. An unknown command is refused before anything is cleared.

## 6. Alternatives considered

- **Keep the 0.1.1 skills as the chain's route** — rejected: they are inert under Team and cannot acknowledge (brief).
- **Remove the skills** — offered and declined. Model-initiated mid-conversation switches under Max would be lost.
- **Keep the skills user-invocable beside the commands** — offered and declined. The Max typeahead would list both forms.
- **Clear first, then report an unknown command (as the brief has it)** — offered and declined in favour of refusing before clearing, so the conversation is never lost for a command that cannot run.
- **Tool always listed (`isDeferred: false`)** — offered and declined. It would put roughly 150 tokens on every request of every session for a tool called a few times per feature cycle.
- **A typed `/cc-relaunch`** — offered and declined as out of scope.
- **Session-only switching by rewriting `model` and `effort` per request in a `turn.step` hook** — rejected. The session's displayed model, `$.session.model()` and the system prompt keep the old model, so the switch is invisible and the launched skill's own session check would misread it.
- **Restoring defaults through `$.config.set`** — rejected: no documented `/config` row holds the model or effort.
- **Switching before clearing** — rejected. On a warm conversation the built-in raises the cache dialog, and under Team the hook that would accept it is bypassed.
- **`required` and `enum` in the input schema** — rejected. Engine-side validation would answer with its own error instead of the contract's refusal lines.
- **One module file** — rejected. Sibling imports were verified, and splitting lets the parser be tested with no engine and each stateful piece own its one flag.

## 7. Risks and issues

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| A plugin-origin `$.command.run` of a skill does not carry the typed command tag | Low | dev-skills' Step 0 asks once before running | The API documents it as "as if the person typed"; acceptance criterion 2 checks it under both profiles |
| A mod cannot write the settings file under the Team default | Medium | The saved default drifts to the last relaunch's model and effort on Team | R6's visible line on every occurrence; acceptance criterion 5 under Team decides whether a follow-up is needed |
| The registered `/cc-model` collides with the hidden `cc:cc-model` skill | Low | The typed command resolves to the skill | Acceptance criterion 8 under both profiles |
| The tool does not survive `/clear` | Low | Only the first stage of a chain relaunches | Extra acceptance check 2; dev-skills falls back to its offer |
| The engine maps a served `McpToolResult` differently from the design's assumption | Low | The model reads a wrapped result | Tests pin the result; acceptance criterion 1 checks the model reads `cc: queued` verbatim |
| The mod API changes between releases (early access) | Medium | The tool stops answering | dev-skills falls back safely; the README names the verified release |
| Two sessions in different terminals switch within the same sub-second window | Very low | One session's restore undoes the other's deliberate change of the same key | Only keys that changed in this switch are restored; accepted |
| A typed `/cc-model` under Team shows the cache dialog on a warm conversation | Certain on Team | One click for the person, who is at the keyboard | Accepted: the only switch hook is bypassed there; the relaunch avoids it by clearing first |
| The model calls the tool unasked | Low | The conversation is cleared | The description restricts use; visible lines show what ran |

## 8. Open questions

None — all decisions closed.

## 9. Rollout plan

1. Build in this repo on its current branch; `claude plugin validate .` and `claude plugin test .` green.
2. Release 0.2.0 with the README updated: the commands, the tool, the Team behaviour and the verified CLI release.
3. Run the acceptance checks in both profiles.
4. Activate in each profile with `/dev:skill-customize session-control`, recording ``Session control: relaunch with the tool `mcp__cc__relaunch`; a live call answers "cc: queued".`` plus the stage profiles and handover mode the person wants.
5. Rollback: reinstall 0.1.1, or delete `session-control.extras`. dev-skills falls back to its offer either way.

The two sides are independent; no joint plan.
