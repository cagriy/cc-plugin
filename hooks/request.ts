export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

type Effort = (typeof EFFORTS)[number]

export type RelaunchPlan = { command: string; name: string; args: string; model?: string; effort?: Effort }

const DISPLAY_CAP = 120

const refuse = (reason: string) => ({ refusal: `cc: refused — ${reason}` })

const isEffort = (value: unknown): value is Effort => EFFORTS.some(effort => effort === value)

export function parseRelaunch(input: Record<string, unknown>): { plan: RelaunchPlan } | { refusal: string } {
  const { command, model, effort } = input
  const text = typeof command === 'string' ? command.trim() : ''
  if (text === '') return refuse('command is required')
  const { name, args } = splitCommand(text)
  if (name === '') return refuse('command must start with /')
  if (effort !== undefined && !isEffort(effort)) return refuse(`effort must be one of ${EFFORTS.join(', ')}`)
  if (model !== undefined && (typeof model !== 'string' || model.trim() === '')) return refuse('model must be a model alias or id')

  const plan: RelaunchPlan = { command: text, name, args }
  if (model !== undefined) plan.model = model.trim()
  if (effort !== undefined) plan.effort = effort

  return { plan }
}

// An empty name means the text is not a `/<name>` command. The whitespace
// separating the name from the arguments is not part of them; newlines inside
// the arguments are.
export function splitCommand(text: string) {
  const [, name = '', args = ''] = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text.trim()) ?? []

  return { name, args }
}

// Counts characters, not UTF-16 units, so a cut never splits a surrogate pair.
export function displayCommand(text: string) {
  const line = text.split(/\r?\n/, 1)[0] ?? ''
  const chars = Array.from(line)

  return chars.length <= DISPLAY_CAP ? line : `${chars.slice(0, DISPLAY_CAP - 1).join('')}…`
}

export function queuedLine(plan: RelaunchPlan) {
  const steps = ['clear']
  if (plan.model !== undefined) steps.push(`model ${plan.model}`)
  if (plan.effort !== undefined) steps.push(`effort ${plan.effort}`)

  return `cc: queued relaunch — ${steps.join(', ')}, then ${displayCommand(plan.command)}`
}
