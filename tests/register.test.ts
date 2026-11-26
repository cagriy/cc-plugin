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

const RELAUNCH = {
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

test('session start registers the relaunch tool, left deferred', async ($, on) => {
  const { seen } = engine(on, {})

  await $.session.start(START)

  expect(seen.tools).toStrictEqual([RELAUNCH])
})

test('a tool that cannot register is named in one line; the commands still register', async ($, on) => {
  const { seen } = engine(on, {}, { denyRegister: 'relaunch' })

  expect(await $.session.start(START)).toEqual({ cwd: '/w' })
  expect(seen.tools).toEqual([])
  expect(seen.registered).toStrictEqual(COMMANDS)
  expect(seen.logs).toHaveLength(1)
  expect(seen.logs[0]).toMatch(/^cc: could not register mcp__cc__relaunch: .*blocked/)
})
