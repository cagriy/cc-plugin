import type { Register } from 'claude-code'
import { acceptOwnSwitch } from './switch'
import { isOwn, requestOf, startTyped } from './typed'

export const register: Register = on => {
  on('classic.PreModelSwitch', async ($, e, next) => acceptOwnSwitch(e, await next(e))).catch(($, e, next) => next(e))

  on('skill.prompt', async ($, e, next) => {
    // A personal skill of the same name is not this plugin's.
    if (e.pluginName !== 'cc' || !isOwn(e.skill)) return next(e)

    return { text: await startTyped($, e.skill.replace(/^cc:/, ''), requestOf(e.text), 'skill') }
  })
}
