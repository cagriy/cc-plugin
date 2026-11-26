import { expect, test } from 'claude-code/testing'
import { displayCommand, EFFORTS, parseRelaunch, queuedLine, splitCommand } from '../hooks/request'

const COMMAND_REQUIRED = { refusal: 'cc: refused — command is required' }
const NO_SLASH = { refusal: 'cc: refused — command must start with /' }
const BAD_EFFORT = { refusal: 'cc: refused — effort must be one of low, medium, high, xhigh, max' }
const BAD_MODEL = { refusal: 'cc: refused — model must be a model alias or id' }

test('a missing, non-string or blank command is refused as required', async () => {
  for (const input of [{}, { command: 5 }, { command: '  ' }]) expect(parseRelaunch(input)).toEqual(COMMAND_REQUIRED)
})

test('a command without a leading /<name> is refused', async () => {
  for (const command of ['review 12', '/']) expect(parseRelaunch({ command })).toEqual(NO_SLASH)
})

test('an effort outside the five levels is refused; an absent one is accepted', async () => {
  for (const effort of ['auto', 'HIGH', '', 5]) expect(parseRelaunch({ command: '/x', effort })).toEqual(BAD_EFFORT)
  expect(parseRelaunch({ command: '/x' })).toStrictEqual({ plan: { command: '/x', name: 'x', args: '' } })
})

test('a blank or non-string model is refused; a padded one is trimmed', async () => {
  for (const model of ['', '   ', 5]) expect(parseRelaunch({ command: '/x', model })).toEqual(BAD_MODEL)
  expect(parseRelaunch({ command: '/x', model: ' opus ' })).toStrictEqual({ plan: { command: '/x', name: 'x', args: '', model: 'opus' } })
})

test('the rules refuse in order: command, then effort, then model', async () => {
  expect(parseRelaunch({ effort: 'auto', model: '' })).toEqual(COMMAND_REQUIRED)
  expect(parseRelaunch({ command: 'review', effort: 'auto', model: '' })).toEqual(NO_SLASH)
  expect(parseRelaunch({ command: '/x', effort: 'auto', model: '' })).toEqual(BAD_EFFORT)
})

test('the command is trimmed and split into name and arguments', async () => {
  expect(parseRelaunch({ command: '  /dev:feature-plan v3 from=feature-design  ' })).toStrictEqual({
    plan: { command: '/dev:feature-plan v3 from=feature-design', name: 'dev:feature-plan', args: 'v3 from=feature-design' },
  })
})

test('multi-line arguments are kept intact', async () => {
  const args = 'v3 from=feature-storm\n\nRestated:\n  - item'
  expect(parseRelaunch({ command: `/dev:feature-design ${args}` })).toStrictEqual({
    plan: { command: `/dev:feature-design ${args}`, name: 'dev:feature-design', args },
  })
})

test('splitCommand gives a bare command empty arguments', async () => {
  expect(splitCommand('/review')).toEqual({ name: 'review', args: '' })
})

test('model and effort each come alone or together; other fields are ignored', async () => {
  const bare = { command: '/x', name: 'x', args: '' }
  expect(parseRelaunch({ command: '/x', model: 'opus' })).toStrictEqual({ plan: { ...bare, model: 'opus' } })
  expect(parseRelaunch({ command: '/x', effort: 'high' })).toStrictEqual({ plan: { ...bare, effort: 'high' } })
  expect(parseRelaunch({ command: '/x', model: 'opus', effort: 'max' })).toStrictEqual({ plan: { ...bare, model: 'opus', effort: 'max' } })
  expect(parseRelaunch({ command: '/x', extra: 1, agentId: 'a1' })).toStrictEqual({ plan: bare })
})

test('displayCommand shows the first line, capped at 120 characters', async () => {
  expect(displayCommand('a\nb')).toBe('a')
  expect(displayCommand('a\r\nb')).toBe('a')
  const fits = `/${'x'.repeat(119)}`
  expect(displayCommand(fits)).toBe(fits)
  for (const long of [`/${'x'.repeat(120)}`, `/${'x'.repeat(199)}`]) expect(displayCommand(long)).toBe(`${long.slice(0, 119)}…`)
  expect(displayCommand('😀'.repeat(200))).toBe(`${'😀'.repeat(119)}…`)
})

test('queuedLine names each step the relaunch will run', async () => {
  const bare = { command: '/x', name: 'x', args: '' }
  expect(queuedLine(bare)).toBe('cc: queued relaunch — clear, then /x')
  expect(queuedLine({ ...bare, model: 'opus' })).toBe('cc: queued relaunch — clear, model opus, then /x')
  expect(queuedLine({ ...bare, effort: 'high' })).toBe('cc: queued relaunch — clear, effort high, then /x')
  expect(
    queuedLine({ command: '/dev:feature-plan v3 from=feature-design', name: 'dev:feature-plan', args: 'v3 from=feature-design', model: 'opus', effort: 'xhigh' }),
  ).toBe('cc: queued relaunch — clear, model opus, effort xhigh, then /dev:feature-plan v3 from=feature-design')
  expect(queuedLine({ command: '/x a\nb', name: 'x', args: 'a\nb' })).toBe('cc: queued relaunch — clear, then /x a')
})

test('EFFORTS lists the five levels in order', async () => {
  expect(EFFORTS).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
})
