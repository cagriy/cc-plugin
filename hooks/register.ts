import type { CommandSpec, Register, ToolSpec } from 'claude-code'
import { messageOf } from './jobs'
import { answerRelaunch } from './relaunch'
import { acceptOwnSwitch } from './switch'
import { commandOfSkill, requestOf, startTyped } from './typed'

// No `isDeferred`, so the tool waits behind ToolSearch; no `required` or
// `enum`, so a bad input reaches the plugin's own refusal lines.
const RELAUNCH: ToolSpec = {
  name: 'relaunch',
  description:
    "Clears this conversation, optionally switches this session's model and effort, then runs a slash command as if the person typed it — all after the current turn ends. Use only when the person, or a skill's instructions, ask for a relaunch. Call it from the main session, at most once per turn, as the turn's last action. A result whose first line starts with `cc: queued` means the relaunch will happen: end your turn. Any other result means nothing was queued.",
  inputSchema: {
    type: 'object',
    properties: {
      command: { type: 'string', description: 'Slash command and arguments, as typed; starts with /; may span lines.' },
      model: { type: 'string', description: 'Model alias or id; absent keeps the current model.' },
      effort: { type: 'string', description: 'One of low, medium, high, xhigh, max; absent keeps the current effort.' },
    },
  },
}

const COMMANDS: readonly CommandSpec[] = [
  {
    name: 'cc-model',
    description: 'Switch the model for the current session only, accepting the prompt-cache confirmation.',
    argumentHint: '<model>',
  },
  {
    name: 'cc-effort',
    description: 'Set the effort level for the current session only, leaving the saved default unchanged.',
    argumentHint: '<low|medium|high|xhigh|max|auto>',
  },
  {
    name: 'cc-clear',
    description: 'Clear the conversation context, then submit a prompt or run a slash command as the next action.',
    argumentHint: '[prompt | /command args]',
  },
]

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    // Each piece that fails is named; the session goes on without it.
    const failed = (what: string) => (error: unknown) => $.ui.log(`cc: could not register ${what}: ${messageOf(error)}`)
    await $.tool.register(RELAUNCH).catch(failed('mcp__cc__relaunch'))
    for (const command of COMMANDS) await $.command.register(command).catch(failed(`/${command.name}`))

    return next(e)
  })

  on('tool.call', { tool: 'mcp__cc__relaunch' }, async ($, e) => {
    const text = await answerRelaunch($, e)

    // The engine takes a registered tool's result only as a string, an array of
    // content blocks or nothing; a refusal is a deny, read as an error result.
    return text.startsWith('cc: queued') ? { result: text } : { deny: text }
  })

  on('command.run', { command: ['cc-model', 'cc-effort', 'cc-clear'] }, async ($, e) => ({
    text: await startTyped($, e.command, e.args, 'command'),
  }))

  on('classic.PreModelSwitch', async ($, e, next) => acceptOwnSwitch(e, await next(e))).catch(($, e, next) => next(e))

  on('skill.prompt', async ($, e, next) => {
    const command = commandOfSkill(e.skill)
    // A personal skill of the same name is not this plugin's.
    if (e.pluginName !== 'cc' || command === undefined) return next(e)

    return { text: await startTyped($, command, requestOf(e.text), 'skill') }
  })
}
