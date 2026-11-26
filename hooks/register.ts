import type { CommandSpec, Register } from 'claude-code'
import { acceptOwnSwitch } from './switch'
import { isOwn, requestOf, startTyped } from './typed'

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
    for (const command of COMMANDS) {
      try {
        await $.command.register(command)
      } catch (error) {
        $.ui.log(`cc: could not register /${command.name}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    return next(e)
  })

  on('command.run', { command: ['cc-model', 'cc-effort', 'cc-clear'] }, async ($, e) => ({
    text: await startTyped($, e.command, e.args, 'command'),
  }))

  on('classic.PreModelSwitch', async ($, e, next) => acceptOwnSwitch(e, await next(e))).catch(($, e, next) => next(e))

  on('skill.prompt', async ($, e, next) => {
    // A personal skill of the same name is not this plugin's.
    if (e.pluginName !== 'cc' || !isOwn(e.skill)) return next(e)

    return { text: await startTyped($, e.skill.replace(/^cc:/, ''), requestOf(e.text), 'skill') }
  })
}
