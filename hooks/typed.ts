import type { EngineInterface } from 'claude-code'
import { later } from './jobs'
import { displayCommand, splitCommand } from './request'
import { reportSwitch, switchForSession } from './switch'

const MODEL_USAGE = 'Usage: /cc-model <model>: an alias (opus, sonnet, haiku, …) or a full model id'
const EFFORT_USAGE = 'Usage: /cc-effort <low|medium|high|xhigh|max|auto>'

export const OWN: readonly string[] = ['cc-model', 'cc-effort', 'cc-clear']

// Each skill's typed command. The engine refuses to register a command whose
// name one of the plugin's own skills holds, so the two never share a name.
const SKILLS: ReadonlyMap<string, string> = new Map([
  ['switch-model', 'cc-model'],
  ['set-effort', 'cc-effort'],
  ['clear-and-run', 'cc-clear'],
])

export function isOwn(name: string) {
  return OWN.includes(name)
}

export function commandOfSkill(skill: string): string | undefined {
  return SKILLS.get(skill.replace(/^cc:/, ''))
}

// What follows `Request:` in the skill body, every line of it; nothing when no
// argument was given.
export function requestOf(text: string) {
  const request = /^Request:([\s\S]*)$/m.exec(text)?.[1]?.trim() ?? ''

  return request === '$ARGUMENTS' ? '' : request
}

// The skill path's replies are read by the model, so they ask it to answer;
// the command path's are read by the person.
export async function startTyped($: EngineInterface, name: string, request: string, via: 'skill' | 'command'): Promise<string> {
  const action = request.trim()
  if (name === 'cc-model' && action === '') return `Model: ${await $.session.model()}\n${MODEL_USAGE}`
  if (name === 'cc-effort' && action === '') return EFFORT_USAGE
  later($, () => runOwn($, name, action))
  const reply = (text: string) => (via === 'skill' ? `${text} Reply in one line saying so.` : text)
  if (name === 'cc-model') return reply(`Switching this session's model to ${action}, for this session only.`)
  if (name === 'cc-effort') return reply(`Setting this session's effort to ${action}, for this session only.`)
  if (action === '') return reply('Clearing the context.')

  return reply(`Clearing the context, then running: ${via === 'command' ? displayCommand(action) : action}.`)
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

  const { name, args } = splitCommand(action)
  // This plugin's own commands skip its own hook when it runs them, so they run here.
  if (isOwn(name)) return runOwn($, name, args)

  await $.command.run({ command: name, args })
}
