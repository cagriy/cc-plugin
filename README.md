# cc

Claude Code plugin with three skills that change the current session only.

| Skill | Does |
| --- | --- |
| `/cc:cc-model <model>` | Switches the model via `/model`, accepts the "Switch model?" prompt-cache confirmation, keeps the saved default. No argument: shows the current model. |
| `/cc:cc-effort <level>` | Sets the effort via `/effort` (`low`, `medium`, `high`, `xhigh`, `max`, `auto`), keeps the saved default. |
| `/cc:cc-clear [action]` | Runs `/clear`, then the action: a `/command args` runs as typed, anything else is submitted as your prompt. |

```
/cc:cc-model sonnet
/cc:cc-effort low
/cc:cc-clear /cc:cc-model haiku
/cc:cc-clear pick up the next open bug
```

Plugin skills are namespaced by plugin name, so they are typed `/cc:<skill>`.

## How

- **Skills, one hook.** Each `SKILL.md` carries `Request: $ARGUMENTS`. The mod's `skill.prompt` hook reads that line and does the work. You or the model can run them; each description limits the model to running one when you ask.
- **Cache confirmation.** With a warm prompt cache, `/model` asks before switching. While its own switch runs, the plugin answers the `PreModelSwitch` hook with `allow` and reports the quoted rebuild cost. Other hooks' denials stand. Switches the plugin did not start are untouched.
- **Session only.** Interactive `/model` and `/effort` save the choice as the default for new sessions. The plugin snapshots `model`, `effortLevel` and `modelSettings` in `$CLAUDE_CONFIG_DIR/settings.json` (default `~/.claude/settings.json`) and restores them after the switch.
- **Deferred run.** A skill's hook answers first; the switch or clear runs once the turn has ended.

## Install

The repository is its own marketplace (`cc-plugin`). Local scope, for one project:

```
claude plugin marketplace add /path/to/cc-plugin --scope local
claude plugin install cc@cc-plugin --scope local
```

The plugin is read from the folder: after an edit, run `/reload-plugins`. To try it without installing: `claude --plugin-dir /path/to/cc-plugin`.

Built and tested on Claude Code 2.1.312. Mods are early access; the API may change between releases.

## Develop

```
claude plugin validate .
claude plugin test .
npx -p typescript tsc -p .   # types laid by the engine in .claude-plugin/types once loaded
```
