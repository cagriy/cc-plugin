import { expect, test } from 'claude-code/testing'
import { engine } from './fixture'

const START = { cwd: '/w', surface: 'terminal', isInteractive: true } as const

const COMMANDS = [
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

test('session start registers the three typed commands', async ($, on) => {
  const { seen } = engine(on, {})

  expect(await $.session.start(START)).toEqual({ cwd: '/w' })
  expect(seen.registered).toStrictEqual(COMMANDS)
  expect(seen.logs).toEqual([])
})

test('a command that cannot register is named in one line; the rest still register', async ($, on) => {
  const { seen } = engine(on, {}, { denyRegister: 'cc-effort' })

  expect(await $.session.start(START)).toEqual({ cwd: '/w' })
  expect(seen.registered.map(spec => spec.name)).toEqual(['cc-model', 'cc-clear'])
  expect(seen.logs).toHaveLength(1)
  expect(seen.logs[0]).toMatch(/^cc: could not register \/cc-effort: .*blocked/)
})
