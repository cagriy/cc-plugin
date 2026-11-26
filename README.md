# cc

Claude Code plugin with three commands that change the current session only, and a tool the model calls to clear the conversation and run a command in the new one.

| Command | Does |
| --- | --- |
| `/cc-model <model>` | Switches the model via `/model`, accepts the "Switch model?" prompt-cache confirmation, keeps the saved default. No argument: shows the current model. |
| `/cc-effort <level>` | Sets the effort via `/effort` (`low`, `medium`, `high`, `xhigh`, `max`, `auto`), keeps the saved default. |
| `/cc-clear [action]` | Runs `/clear`, then the action: a `/command args` runs as typed, anything else is submitted as your prompt. |

```
/cc-model sonnet
/cc-effort low
/cc-clear /cc-model haiku
/cc-clear pick up the next open bug
```

## Relaunch tool

`mcp__cc__relaunch` clears the conversation, optionally switches this session's model and effort, then runs a slash command as if you typed it, all after the current turn ends. It is deferred behind ToolSearch (`select:mcp__cc__relaunch`), so it costs no prompt space until loaded. Its description limits the model to calls you or a skill asked for.

| Input | |
| --- | --- |
| `command` | Required. Slash command and arguments, as typed; starts with `/`; may span lines. |
| `model` | Optional. Alias or id; absent keeps the current model. |
| `effort` | Optional. `low`, `medium`, `high`, `xhigh` or `max`; absent keeps the current effort. |

A valid call answers in the same turn with `cc: queued relaunch — clear[, model <model>][, effort <effort>], then <command>`. Once the turn ends it runs `/clear`, then `/model` and `/effort` when given, then the command with its arguments intact. No dialog appears, and the saved defaults are kept.

Any other call queues nothing and answers, as an error result, with the first of these that applies:

1. `cc: refused — main session only`: called from a subagent, teammate or workflow agent.
2. `cc: refused — a relaunch is already queued`: one relaunch at a time, until it has run.
3. `cc: refused — command is required`
4. `cc: refused — command must start with /`
5. `cc: refused — effort must be one of low, medium, high, xhigh, max`
6. `cc: refused — model must be a model alias or id`
7. `cc: refused — unknown command /<name>`: not in the session's command list. Checked before anything is cleared.

After the turn, each failure prints one `cc:` line. A refused model or effort is named and the relaunch goes on. A failed clear abandons the relaunch and names the command to run yourself. A command that cannot run is named. Lines show a command's first line, up to 120 characters; the command text is stored nowhere.

### dev-skills session control

dev-skills' `session-control` uses this tool to run each feature-chain stage on its own model and effort and to hand over between stages in a cleared conversation. To turn it on, run `/dev:skill-customize session-control` in each profile and record:

```
Session control: relaunch with the tool `mcp__cc__relaunch`; a live call answers "cc: queued".
```

Add the stage profiles and handover mode you want. Without the tool, dev-skills falls back to offering the next stage.

## How

- **Commands.** The plugin registers `/cc-model`, `/cc-effort` and `/cc-clear` at session start and serves them from its `command.run` hook. Typed mid-turn, a command waits for the turn to end. A command or the tool that fails to register prints `cc: could not register <name>: <message>`; the session goes on without it.
- **Skills, model-only.** `cc:switch-model`, `cc:set-effort` and `cc:clear-and-run` are out of your typeahead; the model runs one when you ask it to. They cannot share the commands' names: Claude Code refuses to register a command whose name one of the plugin's skills holds. The `skill.prompt` hook reads what follows the skill's `Request:` and does the work. Above that line each skill carries a fallback: where the hook does not run, the model tells you to type the command and changes nothing.
- **Cache confirmation.** With a warm prompt cache, `/model` asks before switching. While its own switch runs, the plugin answers the `PreModelSwitch` hook with `allow` and reports the quoted rebuild cost. Other hooks' denials stand. Switches the plugin did not start are untouched. A relaunch clears first, so its cache is cold and no dialog appears.
- **Session only.** Interactive `/model` and `/effort` save the choice as the default for new sessions. The plugin snapshots `model`, `effortLevel` and `modelSettings` in `$CLAUDE_CONFIG_DIR/settings.json` (default `~/.claude/settings.json`) and puts back the keys the switch changed. If that write fails, one line names each changed key and its new value.
- **Deferred run.** A command, skill or the tool answers first; the work runs once the turn has ended, one job at a time.
- **Team organisations.** A Claude Team organisation's security default bypasses the plugin's `skill.prompt` and `PreModelSwitch` hooks. The skills then only tell the model to ask you for the command; the commands and the tool work. A typed `/cc-model` on a warm conversation shows the "Switch model?" dialog. Whether the plugin may write the settings file there is unverified.

## Install

From the [ai-tools](https://github.com/cagriy/ai-tools) marketplace:

```
/plugin marketplace add cagriy/ai-tools
/plugin install cc@ai-tools
```

Built and tested on Claude Code 2.1.332. Mods are early access; the API may change between releases.

## Develop

```
claude --plugin-dir .         # run with this folder's copy
claude plugin validate .
claude plugin test .
npx -p typescript tsc -p .   # types laid by the engine in .claude-plugin/types once loaded
claude -p --plugin-dir . /cc-model   # live check: prints the usage line; the mocked tests cannot see a refused registration
```
