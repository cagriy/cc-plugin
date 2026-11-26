import type { EngineInterface } from 'claude-code'
import { later } from './jobs'
import { reportSwitch, switchForSession } from './switch'

const MODEL_USAGE = 'Usage: /cc-model <model>: an alias (opus, sonnet, haiku, …) or a full model id'
const EFFORT_USAGE = 'Usage: /cc-effort <low|medium|high|xhigh|max|auto>'

export const OWN: readonly string[] = ['cc-model', 'cc-effort', 'cc-clear']

export function isOwn(name: string) {
  return OWN.includes(name.replace(/^cc:/, ''))
}

// What follows `Request:` in the skill body, every line of it; nothing when no
// argument was given.
export function requestOf(text: string) {
  const request = /^Request:([\s\S]*)$/m.exec(text)?.[1]?.trim() ?? ''

  return request === '$ARGUMENTS' ? '' : request
}

// The skill path's replies are read by the model, so they ask it to answer.
export async function startTyped($: EngineInterface, name: string, request: string, via: 'skill'): Promise<string> {
  if (name === 'cc-model' && request === '') return `Model: ${await $.session.model()}\n${MODEL_USAGE}`
  if (name === 'cc-effort' && request === '') return EFFORT_USAGE
  later($, () => runOwn($, name, request))
  if (name === 'cc-model') return `Switching this session's model to ${request}, for this session only. Reply in one line saying so.`
  if (name === 'cc-effort') return `Setting this session's effort to ${request}, for this session only. Reply in one line saying so.`

  return request === '' ? 'Clearing the context. Reply in one line saying so.' : `Clearing the context, then running: ${request}. Reply in one line saying so.`
}

// Runs commands, so only from a job (`later`).
export async function runOwn($: EngineInterface, name: string, args: string): Promise<void> {
  if (name === 'cc-clear') return clearThen($, args)
  if (name !== 'cc-model' && name !== 'cc-effort') return
  if (args === '') {
    $.ui.log(name === 'cc-model' ? MODEL_USAGE : EFFORT_USAGE)
    return
  }

  const command = name === 'cc-model' ? 'model' : 'effort'
  await reportSwitch($, command, args, await switchForSession($, command, args))
}

export async function clearThen($: EngineInterface, action: string): Promise<void> {
  await $.command.run({ command: 'clear' })
  if (action === '') return
  if (!action.startsWith('/')) {
    // The person typed it, so the model reads it as theirs.
    await $.prompt.submit({ text: action, asUser: true })
    return
  }

  const [, name = '', rest = ''] = /^\/(\S+)\s*([\s\S]*)$/.exec(action) ?? []
  const bare = name.replace(/^cc:/, '')
  const args = rest.trim()
  // This plugin's own skills are not commands, so they run here.
  if (isOwn(name)) return runOwn($, bare, args)

  await $.command.run({ command: name, args })
}
