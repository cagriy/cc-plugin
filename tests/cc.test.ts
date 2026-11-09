import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { expect, mock, test } from 'claude-code/testing'

const SETTINGS = '/cfg/settings.json'

// Stands in for the engine beneath the plugin: a settings file in memory, the
// built-in /model and /effort writing to it as an interactive session does,
// and a record of every command, prompt and transcript line.
function engine(on: On, files: Record<string, string>) {
  const seen = { ran: [] as string[], prompts: [] as string[], logs: [] as string[] }
  const model = { id: 'claude-opus-5-5' }
  const save = (patch: Record<string, unknown>) => {
    const old = files[SETTINGS] === undefined ? {} : JSON.parse(files[SETTINGS])
    files[SETTINGS] = JSON.stringify({ ...old, ...patch }, null, 2)
  }

  mock.env(on, { CLAUDE_CONFIG_DIR: '/cfg' })
  on('fs.read', (_, e) => {
    const text = files[e.path]

    return text === undefined ? { deny: `ENOENT: ${e.path}` } : { value: text }
  })
  on('fs.write', (_, e) => {
    files[e.path] = e.text

    return { value: undefined }
  })
  on('session.model', () => ({ value: model.id }))
  on('ui.log', (_, e) => {
    seen.logs.push(e.text)

    return { value: undefined }
  })
  on('prompt.submit', (_, e) => {
    seen.prompts.push(e.origin.kind === 'plugin' && e.origin.asUser ? e.text : `framed: ${e.text}`)

    return { text: e.text }
  })
  on('skill.prompt', (_, e) => ({ text: `engine: ${e.text}` }))
  on('classic.PreModelSwitch', () => ({}))

  return { seen, model, save }
}

// A skill run as the person typed it: the body's `Request: $ARGUMENTS` line.
function skill($: Engine, name: string, args = '') {
  return $.skill.prompt({
    skill: `cc:${name}`,
    text: `Request: ${args}`,
    source: 'plugin',
    pluginName: 'cc',
  })
}

function preModelSwitch(isWarm: boolean) {
  return {
    from_model: 'claude-opus-5-5',
    to_model: 'claude-sonnet-5-5',
    requested_model: 'sonnet',
    source: 'command',
    context_tokens: 52000,
    prompt_cache_warm: isWarm,
    cache_ttl: '1h',
    estimated_cache_write_usd: 0.21,
    pricing: 'catalog',
  } as const
}

test('/cc-model switches the model, accepts the cache confirmation, keeps the saved default', async ($, on) => {
  const files: Record<string, string> = {
    [SETTINGS]: JSON.stringify({ model: 'opus[1m]', theme: 'dark' }, null, 2),
  }
  const { seen, model, save } = engine(on, files)
  const clock = mock.clock(on)
  let decision: string | undefined
  on('command.run', async (_, e) => {
    seen.ran.push(`/${e.command} ${e.args}`.trim())
    decision = (await $.classic.PreModelSwitch(preModelSwitch(true))).permissionDecision
    model.id = 'claude-sonnet-5-5'
    save({ model: e.args })

    return { text: 'Set model to Sonnet 5.5 and saved as your default for new sessions' }
  })

  const { text } = await skill($, 'cc-model', 'sonnet')
  await clock.settle()

  expect(text).toMatch(/sonnet/)
  expect(seen.ran).toEqual(['/model sonnet'])
  expect(decision).toBe('allow')
  expect(JSON.parse(files[SETTINGS] ?? '')).toEqual({ model: 'opus[1m]', theme: 'dark' })
  expect(seen.logs.join('\n')).toMatch(/claude-sonnet-5-5 for this session only/)
  expect(seen.logs.join('\n')).toMatch(/\$0\.21/)
})

test('/cc-model to the model saved as default still reports the switch', async ($, on) => {
  const files: Record<string, string> = { [SETTINGS]: JSON.stringify({ model: 'sonnet' }, null, 2) }
  const { seen, model, save } = engine(on, files)
  const clock = mock.clock(on)
  on('command.run', (_, e) => {
    model.id = 'claude-sonnet-5-5'
    save({ model: e.args })

    return { text: 'Set model to `Sonnet 5.5` and saved as your default for new sessions' }
  })

  await skill($, 'cc-model', 'sonnet')
  await clock.settle()

  expect(JSON.parse(files[SETTINGS] ?? '')).toEqual({ model: 'sonnet' })
  expect(seen.logs.join('\n')).toMatch(/claude-sonnet-5-5 for this session only/)
})

test('/cc-model reports nothing when the built-in refuses the model', async ($, on) => {
  const { seen } = engine(on, { [SETTINGS]: '{}' })
  const clock = mock.clock(on)
  on('command.run', () => ({ text: "Model 'nope' not found" }))

  await skill($, 'cc-model', 'nope')
  await clock.settle()

  expect(seen.logs).toEqual([])
})

test('only the /model the plugin queued has its cache confirmation accepted', async ($, on) => {
  const { seen } = engine(on, { [SETTINGS]: '{}' })
  const clock = mock.clock(on)
  const decisions: (string | undefined)[] = []
  on('command.run', async () => {
    const asked = [
      { ...preModelSwitch(true), requested_model: 'haiku', estimated_cache_write_usd: 0.5 },
      { ...preModelSwitch(true), source: 'picker' as const, estimated_cache_write_usd: 0.5 },
      preModelSwitch(true),
    ]
    for (const input of asked) decisions.push((await $.classic.PreModelSwitch(input)).permissionDecision)

    return { text: 'Set model to `Sonnet 5.5` and saved as your default for new sessions' }
  })

  await skill($, 'cc-model', 'sonnet')
  await clock.settle()

  expect(decisions).toEqual([undefined, undefined, 'allow'])
  expect(seen.logs.join('\n')).toMatch(/\$0\.21/)
})

test('a model switch during /cc-effort keeps the engine confirmation', async ($, on) => {
  engine(on, { [SETTINGS]: '{}' })
  const clock = mock.clock(on)
  let decision: string | undefined = 'unset'
  on('command.run', async () => {
    decision = (await $.classic.PreModelSwitch(preModelSwitch(true))).permissionDecision

    return { text: 'Set effort level to low (saved as your default for new sessions)' }
  })

  await skill($, 'cc-effort', 'low')
  await clock.settle()

  expect(decision).toBeUndefined()
})

test('a model switch the plugin did not start keeps the engine confirmation', async ($, on) => {
  engine(on, {})
  const result = await $.classic.PreModelSwitch(preModelSwitch(true))

  expect(result.permissionDecision).toBeUndefined()
})

test('/cc-model removes a model key the user settings never had', async ($, on) => {
  const files: Record<string, string> = {}
  const { seen, model, save } = engine(on, files)
  const clock = mock.clock(on)
  on('command.run', (_, e) => {
    seen.ran.push(`/${e.command} ${e.args}`)
    model.id = 'claude-haiku-5-5'
    save({ model: e.args })

    return { text: 'ok' }
  })

  await skill($, 'cc-model', 'haiku')
  await clock.settle()

  expect(seen.ran).toEqual(['/model haiku'])
  expect(JSON.parse(files[SETTINGS] ?? '')).toEqual({})
})

test('/cc-model with no model shows usage and switches nothing', async ($, on) => {
  const { seen } = engine(on, {})
  on('command.run', (_, e) => {
    seen.ran.push(e.command)

    return { text: 'ok' }
  })

  const { text } = await skill($, 'cc-model')

  expect(text).toMatch(/Usage: \/cc-model <model>/)
  expect(text).toMatch(/claude-opus-5-5/)
  expect(seen.ran).toEqual([])
})

test('/cc-effort sets the effort and keeps the saved effort settings', async ($, on) => {
  const saved = {
    effortLevel: 'xhigh',
    modelSettings: { 'claude-opus-5-5': { effortLevel: 'xhigh', autoCompactWindow: 400000 } },
  }
  const files: Record<string, string> = { [SETTINGS]: JSON.stringify(saved, null, 2) }
  const { seen, save } = engine(on, files)
  const clock = mock.clock(on)
  on('command.run', (_, e) => {
    seen.ran.push(`/${e.command} ${e.args}`)
    save({ modelSettings: { 'claude-opus-5-5': { effortLevel: e.args, autoCompactWindow: 400000 } } })

    return { text: 'Set effort level to low (saved as your default for new sessions)' }
  })

  await skill($, 'cc-effort', 'low')
  await clock.settle()

  expect(seen.ran).toEqual(['/effort low'])
  expect(JSON.parse(files[SETTINGS] ?? '')).toEqual(saved)
  expect(seen.logs.join('\n')).toMatch(/low for this session only/)
})

test('/cc-clear clears, then submits the rest as the person prompt', async ($, on) => {
  const { seen } = engine(on, {})
  const clock = mock.clock(on)
  on('command.run', (_, e) => {
    seen.ran.push(`/${e.command} ${e.args}`.trim())

    return { text: '' }
  })

  await skill($, 'cc-clear', 'summarise the open bugs')
  await clock.settle()

  expect(seen.ran).toEqual(['/clear'])
  expect(seen.prompts).toEqual(['summarise the open bugs'])
})

test('/cc-clear submits a multi-line prompt whole', async ($, on) => {
  const { seen } = engine(on, {})
  const clock = mock.clock(on)
  on('command.run', () => ({ text: '' }))

  await skill($, 'cc-clear', 'line one\nline two')
  await clock.settle()

  expect(seen.prompts).toEqual(['line one\nline two'])
})

test('/cc-clear clears, then runs a slash command', async ($, on) => {
  const { seen } = engine(on, {})
  const clock = mock.clock(on)
  on('command.run', (_, e) => {
    seen.ran.push(`/${e.command} ${e.args}`.trim())

    return { text: '' }
  })

  await skill($, 'cc-clear', '/review 12 --strict')
  await clock.settle()

  expect(seen.ran).toEqual(['/clear', '/review 12 --strict'])
  expect(seen.prompts).toEqual([])
})

test('/cc-clear can chain into its own commands', async ($, on) => {
  const files: Record<string, string> = { [SETTINGS]: '{}' }
  const { seen, save } = engine(on, files)
  const clock = mock.clock(on)
  on('command.run', (_, e) => {
    seen.ran.push(`/${e.command} ${e.args}`.trim())
    if (e.command === 'effort') save({ effortLevel: e.args })

    return { text: '' }
  })

  await skill($, 'cc-clear', '/cc-effort high')
  await clock.settle()

  expect(seen.ran).toEqual(['/clear', '/effort high'])
  expect(JSON.parse(files[SETTINGS] ?? '')).toEqual({})
})

test('/cc-clear with nothing after it only clears', async ($, on) => {
  const { seen } = engine(on, {})
  const clock = mock.clock(on)
  on('command.run', (_, e) => {
    seen.ran.push(`/${e.command} ${e.args}`.trim())

    return { text: '' }
  })

  await skill($, 'cc-clear')
  await clock.settle()

  expect(seen.ran).toEqual(['/clear'])
  expect(seen.prompts).toEqual([])
})

test('a skill the mod does not own passes through to the engine', async ($, on) => {
  engine(on, {})

  const { text } = await $.skill.prompt({ skill: 'commit', text: 'Write a commit.' })

  expect(text).toBe('engine: Write a commit.')
})

test('a personal skill named like one of the plugin skills passes through', async ($, on) => {
  engine(on, {})

  const { text } = await $.skill.prompt({ skill: 'cc-model', text: 'Request: sonnet', source: 'userSettings' })

  expect(text).toBe('engine: Request: sonnet')
})
