import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { expect, mock, test } from 'claude-code/testing'
import { engine, preModelSwitch, relaunch, SETTINGS } from './fixture'

const SAVED = { model: 'opus[1m]', effortLevel: 'medium', theme: 'dark' }
const PLAN = '/dev:feature-plan v3 from=feature-design'
const DESIGN = '/dev:feature-design v3 from=feature-storm'
const ALREADY = 'cc: refused — a relaunch is already queued'
// What the mocked engine rejects a run with when `reject` passes it on.
const UNSERVED = 'no implementation for command.run'

type Setup = { commands?: readonly string[]; writeDenied?: string; modelDenied?: string; reject?: string; warm?: boolean }

// The engine with the built-ins a relaunch runs: /model and /effort switch and
// save as an interactive session does, and /model refuses `nope` in its own
// words. `reject` names the one command whose run rejects; `warm` makes /model
// ask the cache confirmation first.
function start($: Engine, on: On, setup: Setup = {}) {
  const files: Record<string, string> = { [SETTINGS]: JSON.stringify(SAVED, null, 2) }
  const { seen, model, save } = engine(on, files, setup)
  const clock = mock.clock(on)
  const decisions: (string | undefined)[] = []
  on('command.run', async (_, e, next) => {
    seen.ran.push(`/${e.command} ${e.args}`.trim())
    if (e.command === setup.reject) return next(e)
    if (e.command === 'model') {
      if (e.args === 'nope') return { text: "Model 'nope' not found" }
      if (setup.warm) {
        const asked = await $.classic.PreModelSwitch({ ...preModelSwitch(true), requested_model: e.args })
        decisions.push(asked.permissionDecision)
      }
      model.id = `claude-${e.args}-5-5`
      save({ model: e.args })

      return { text: `Set model to ${e.args} and saved as your default for new sessions` }
    }
    if (e.command === 'effort') {
      save({ effortLevel: e.args })

      return { text: `Set effort level to ${e.args} (saved as your default for new sessions)` }
    }

    return { text: '' }
  })

  return { seen, files, clock, decisions }
}

test('a valid call is acknowledged as queued in the same turn', async ($, on) => {
  start($, on, { commands: ['dev:feature-plan'] })

  const answer = await $.tool.call({ tool: 'mcp__cc__relaunch', model: 'opus', effort: 'xhigh', command: PLAN })

  // A plain string: the engine refuses an MCP-style `{ content, isError }` object.
  expect(answer).toStrictEqual({ result: `cc: queued relaunch — clear, model opus, effort xhigh, then ${PLAN}` })
})

test('a refused call is a deny, which the model reads as an error result', async ($, on) => {
  start($, on, { commands: ['dev:feature-plan'] })

  const answer = await $.tool.call({ tool: 'mcp__cc__relaunch', command: 'nope' })

  expect(answer).toStrictEqual({ deny: 'cc: refused — command must start with /' })
})

test('once the turn ends it clears, switches, runs the command and keeps the saved defaults', async ($, on) => {
  const { seen, files, clock } = start($, on, { commands: ['dev:feature-plan'] })

  await relaunch($, { model: 'opus', effort: 'xhigh', command: PLAN })
  await clock.settle()

  expect(seen.ran).toEqual(['/clear', '/model opus', '/effort xhigh', PLAN])
  expect(JSON.parse(files[SETTINGS] ?? '')).toEqual(SAVED)
  expect(seen.logs).toEqual([
    'claude-opus-5-5 for this session only; saved default unchanged.',
    'xhigh for this session only; saved default unchanged.',
  ])
})

test('a command-only relaunch clears and runs the command without reading the settings', async ($, on) => {
  const { seen, clock } = start($, on, { commands: ['dev:feature-design'] })

  await relaunch($, { command: DESIGN })
  await clock.settle()

  expect(seen.ran).toEqual(['/clear', DESIGN])
  expect(seen.reads).toEqual([])
})

test('a multi-line command reaches the command with its arguments intact', async ($, on) => {
  const { seen, clock } = start($, on, { commands: ['dev:feature-design'] })
  const command = `${DESIGN}\n\nRestated:\n  - item`

  await relaunch($, { command })
  await clock.settle()

  expect(seen.ran).toEqual(['/clear', command])
})

test('a second call while one is queued is refused; one after it ran is queued', async ($, on) => {
  const { seen, clock } = start($, on, { commands: ['dev:feature-plan', 'dev:feature-design'] })

  await relaunch($, { command: PLAN })
  const second = await relaunch($, { command: DESIGN })
  await clock.settle()
  const third = await relaunch($, { command: DESIGN })

  expect(second).toEqual({ text: ALREADY, isError: true })
  expect(seen.ran).toEqual(['/clear', PLAN])
  expect(third.text).toBe(`cc: queued relaunch — clear, then ${DESIGN}`)
})

test('of two calls made together exactly one is queued', async ($, on) => {
  start($, on, { commands: ['dev:feature-plan', 'dev:feature-design'] })

  const results = await Promise.all([relaunch($, { command: PLAN }), relaunch($, { command: DESIGN })])
  const texts = results.map(({ text }) => text)

  expect(texts.filter(text => text.startsWith('cc: queued'))).toHaveLength(1)
  expect(texts.filter(text => text === ALREADY)).toHaveLength(1)
})

test('a call from a subagent is refused and runs nothing', async ($, on) => {
  const { seen, clock } = start($, on, { commands: ['dev:feature-plan'] })

  const result = await relaunch($, { command: PLAN, agentId: 'a1' })
  await clock.settle()

  expect(result).toEqual({ text: 'cc: refused — main session only', isError: true })
  expect(seen.ran).toEqual([])
})

test('the session checks refuse before the input is read', async ($, on) => {
  start($, on, { commands: ['dev:feature-plan'] })

  const fromSubagent = await relaunch($, { command: 'review', agentId: 'a1' })
  await relaunch($, { command: PLAN })
  const whileQueued = await relaunch($, { command: 'review' })

  expect(fromSubagent.text).toBe('cc: refused — main session only')
  expect(whileQueued.text).toBe(ALREADY)
})

test('a command the session does not have is refused before anything is cleared', async ($, on) => {
  const { seen, clock } = start($, on, { commands: ['dev:feature-plan'] })

  const unknown = await relaunch($, { command: '/nope' })
  await clock.settle()
  const otherCase = await relaunch($, { command: '/DEV:Feature-Plan v3' })

  expect(unknown).toEqual({ text: 'cc: refused — unknown command /nope', isError: true })
  expect(seen.ran).toEqual([])
  expect(otherCase.text).toBe('cc: queued relaunch — clear, then /DEV:Feature-Plan v3')
})

test('a command list that cannot be read skips the check', async ($, on) => {
  const { seen, clock } = start($, on)

  const { text } = await relaunch($, { command: PLAN })
  await clock.settle()

  expect(text).toBe(`cc: queued relaunch — clear, then ${PLAN}`)
  expect(seen.ran).toEqual(['/clear', PLAN])
})

test('a failed clear abandons the relaunch, names the command and frees the next call', async ($, on) => {
  const { seen, clock } = start($, on, { commands: ['dev:feature-plan'], reject: 'clear' })

  await relaunch($, { model: 'opus', command: PLAN })
  await clock.settle()
  const next = await relaunch($, { command: PLAN })

  expect(seen.ran).toEqual(['/clear'])
  expect(seen.logs).toEqual([`cc: relaunch abandoned — the clear failed (${UNSERVED}). Run it yourself: ${PLAN}`])
  expect(next.text).toStartWith('cc: queued')
})

test('a model the built-in refuses is named, and the effort and command still run', async ($, on) => {
  const { seen, clock } = start($, on, { commands: ['dev:feature-plan'] })

  await relaunch($, { model: 'nope', effort: 'xhigh', command: PLAN })
  await clock.settle()

  expect(seen.ran).toEqual(['/clear', '/model nope', '/effort xhigh', PLAN])
  expect(seen.logs).toEqual([
    "cc: model nope was refused: Model 'nope' not found.",
    'xhigh for this session only; saved default unchanged.',
  ])
})

test('a model run that rejects is named with the rejection, and the relaunch goes on', async ($, on) => {
  const { seen, clock } = start($, on, { commands: ['dev:feature-plan'], reject: 'model' })

  await relaunch($, { model: 'opus', effort: 'xhigh', command: PLAN })
  await clock.settle()

  expect(seen.ran).toEqual(['/clear', '/model opus', '/effort xhigh', PLAN])
  expect(seen.logs).toEqual([`cc: model opus was refused: ${UNSERVED}.`, 'xhigh for this session only; saved default unchanged.'])
})

test('a saved default that cannot be restored is named, and the command still runs', async ($, on) => {
  const { seen, clock } = start($, on, { commands: ['dev:feature-plan'], writeDenied: 'EACCES' })

  await relaunch($, { model: 'opus', command: PLAN })
  await clock.settle()

  expect(seen.ran).toEqual(['/clear', '/model opus', PLAN])
  expect(seen.logs).toHaveLength(1)
  expect(seen.logs[0]).toMatch(/^cc: saved default changed and could not be restored \(.*EACCES.*\): model is now "opus"\.$/)
})

test('a relaunch into the plugin own commands runs them in-process, unchecked', async ($, on) => {
  const { seen, files, clock } = start($, on, { commands: ['dev:feature-plan'] })

  const effort = await relaunch($, { command: '/cc-effort high' })
  await clock.settle()
  const model = await relaunch($, { command: '/cc-model sonnet' })
  await clock.settle()

  expect([effort.text, model.text]).toEqual([
    'cc: queued relaunch — clear, then /cc-effort high',
    'cc: queued relaunch — clear, then /cc-model sonnet',
  ])
  expect(seen.ran).toEqual(['/clear', '/effort high', '/clear', '/model sonnet'])
  expect(JSON.parse(files[SETTINGS] ?? '')).toEqual(SAVED)
})

test('the cache confirmation of the relaunch model switch is accepted', async ($, on) => {
  const { clock, decisions } = start($, on, { commands: ['dev:feature-plan'], warm: true })

  await relaunch($, { model: 'opus', command: PLAN })
  await clock.settle()

  expect(decisions).toEqual(['allow'])
})

test('a command that cannot run is named, and the next call is queued', async ($, on) => {
  const { seen, clock } = start($, on, { commands: ['dev:feature-plan'], reject: 'dev:feature-plan' })

  await relaunch($, { command: PLAN })
  await clock.settle()
  const next = await relaunch($, { command: PLAN })

  expect(seen.ran).toEqual(['/clear', PLAN])
  expect(seen.logs).toEqual([`cc: could not run ${PLAN} — ${UNSERVED}.`])
  expect(next.text).toStartWith('cc: queued')
})

test('a long command is shown by its first 119 characters', async ($, on) => {
  const { seen, clock } = start($, on, { commands: ['dev:feature-plan'], reject: 'dev:feature-plan' })
  const command = `/dev:feature-plan ${'x'.repeat(182)}`
  const shown = `${command.slice(0, 119)}…`

  const { text } = await relaunch($, { command })
  await clock.settle()

  expect(command).toHaveLength(200)
  expect(text).toBe(`cc: queued relaunch — clear, then ${shown}`)
  expect(seen.logs).toEqual([`cc: could not run ${shown} — ${UNSERVED}.`])
})

test('a failure the relaunch did not expect names the command and frees the next call', async ($, on) => {
  const { seen, clock } = start($, on, { commands: ['dev:feature-plan'], modelDenied: 'unavailable' })

  await relaunch($, { model: 'opus', command: PLAN })
  await clock.settle()
  const next = await relaunch($, { command: PLAN })

  expect(seen.ran).toEqual(['/clear', '/model opus'])
  expect(seen.logs).toHaveLength(1)
  expect(seen.logs[0]).toMatch(/^cc: relaunch failed \(.*unavailable.*\); it was meant to run: /)
  expect(seen.logs[0]).toEndWith(`; it was meant to run: ${PLAN}`)
  expect(next.text).toStartWith('cc: queued')
})
