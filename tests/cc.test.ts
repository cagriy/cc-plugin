import type { Engine } from 'claude-code/testing'
import { expect, mock, test } from 'claude-code/testing'
import { engine, preModelSwitch, SETTINGS, SKILL_OF, skill, typed } from './fixture'

// Each action runs once as the model-invoked skill and once as the typed command.
const run = ($: Engine, via: 'skill' | 'command', name: keyof typeof SKILL_OF, args = '') =>
  via === 'skill' ? skill($, SKILL_OF[name], args) : typed($, name, args)

for (const via of ['skill', 'command'] as const) {
  test(`/cc-model switches the model, accepts the cache confirmation, keeps the saved default (via ${via})`, async ($, on) => {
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

    const { text } = await run($, via, 'cc-model', 'sonnet')
    await clock.settle()

    expect(text).toMatch(/sonnet/)
    expect(seen.ran).toEqual(['/model sonnet'])
    expect(decision).toBe('allow')
    expect(JSON.parse(files[SETTINGS] ?? '')).toEqual({ model: 'opus[1m]', theme: 'dark' })
    expect(seen.logs.join('\n')).toMatch(/claude-sonnet-5-5 for this session only/)
    expect(seen.logs.join('\n')).toMatch(/\$0\.21/)
  })

  test(`/cc-model to the model saved as default still reports the switch (via ${via})`, async ($, on) => {
    const files: Record<string, string> = { [SETTINGS]: JSON.stringify({ model: 'sonnet' }, null, 2) }
    const { seen, model, save } = engine(on, files)
    const clock = mock.clock(on)
    on('command.run', (_, e) => {
      model.id = 'claude-sonnet-5-5'
      save({ model: e.args })

      return { text: 'Set model to `Sonnet 5.5` and saved as your default for new sessions' }
    })

    await run($, via, 'cc-model', 'sonnet')
    await clock.settle()

    expect(JSON.parse(files[SETTINGS] ?? '')).toEqual({ model: 'sonnet' })
    expect(seen.logs.join('\n')).toMatch(/claude-sonnet-5-5 for this session only/)
  })

  test(`/cc-model reports nothing when the built-in refuses the model (via ${via})`, async ($, on) => {
    const { seen } = engine(on, { [SETTINGS]: '{}' })
    const clock = mock.clock(on)
    on('command.run', (_, e) => {
      seen.ran.push(`/${e.command} ${e.args}`)

      return { text: "Model 'nope' not found" }
    })

    await run($, via, 'cc-model', 'nope')
    await clock.settle()

    expect(seen.ran).toEqual(['/model nope'])
    expect(seen.logs).toEqual([])
  })

  test(`/cc-model reports a saved default it could not restore (via ${via})`, async ($, on) => {
    const files: Record<string, string> = { [SETTINGS]: JSON.stringify({ model: 'opus[1m]' }, null, 2) }
    const { seen, save } = engine(on, files, { writeDenied: 'EACCES' })
    const clock = mock.clock(on)
    on('command.run', (_, e) => {
      save({ model: e.args })

      return { text: 'Set model to Sonnet 5.5 and saved as your default for new sessions' }
    })

    await run($, via, 'cc-model', 'sonnet')
    await clock.settle()

    expect(seen.logs).toHaveLength(1)
    expect(seen.logs[0]).toMatch(/^cc: saved default changed and could not be restored \(.*EACCES.*\): model is now "sonnet"\.$/)
  })

  test(`/cc-effort caps each value in the restore-failed line (via ${via})`, async ($, on) => {
    const files: Record<string, string> = { [SETTINGS]: JSON.stringify({ effortLevel: 'xhigh' }, null, 2) }
    const { seen } = engine(on, files, { writeDenied: 'EACCES' })
    const clock = mock.clock(on)
    const modelSettings = {
      'claude-opus-5-5': { effortLevel: 'low', autoCompactWindow: 400000 },
      'claude-sonnet-5-5': { effortLevel: 'high', autoCompactWindow: 400000 },
    }
    const json = JSON.stringify(modelSettings)
    on('command.run', () => {
      // Replaces the file, so the saved effortLevel is removed.
      files[SETTINGS] = JSON.stringify({ modelSettings }, null, 2)

      return { text: 'Set effort level to low (saved as your default for new sessions)' }
    })

    await run($, via, 'cc-effort', 'low')
    await clock.settle()

    expect(json.length).toBeGreaterThan(120)
    expect(seen.logs).toHaveLength(1)
    expect(seen.logs[0]).toMatch(/^cc: saved default changed and could not be restored \(.*EACCES.*\): /)
    expect(seen.logs[0]).toEndWith(`): effortLevel is now absent, modelSettings is now ${json.slice(0, 119)}….`)
  })

  test(`/cc-model stays silent when the built-in run is rejected (via ${via})`, async ($, on) => {
    const { seen } = engine(on, { [SETTINGS]: '{}' })
    const clock = mock.clock(on)
    on('command.run', (_, e, next) => next(e))

    await run($, via, 'cc-model', 'sonnet')
    await clock.settle()
    const { permissionDecision } = await $.classic.PreModelSwitch(preModelSwitch(true))

    expect(seen.logs).toEqual([])
    expect(permissionDecision).toBeUndefined()
  })

  test(`/cc-model restores the saved default when its run is rejected after the built-in saved (via ${via})`, async ($, on) => {
    const files: Record<string, string> = { [SETTINGS]: JSON.stringify({ model: 'opus[1m]' }, null, 2) }
    const { seen, model, save } = engine(on, files)
    const clock = mock.clock(on)
    on('command.run', (_, e, next) => {
      model.id = 'claude-sonnet-5-5'
      save({ model: e.args })

      return next(e)
    })

    await run($, via, 'cc-model', 'sonnet')
    await clock.settle()

    expect(JSON.parse(files[SETTINGS] ?? '')).toEqual({ model: 'opus[1m]' })
    expect(seen.logs).toEqual(['claude-sonnet-5-5 for this session only; saved default unchanged.'])
  })

  test(`only the /model the plugin queued has its cache confirmation accepted (via ${via})`, async ($, on) => {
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

    await run($, via, 'cc-model', 'sonnet')
    await clock.settle()

    expect(decisions).toEqual([undefined, undefined, 'allow'])
    expect(seen.logs.join('\n')).toMatch(/\$0\.21/)
  })

  test(`a model switch during /cc-effort keeps the engine confirmation (via ${via})`, async ($, on) => {
    const { seen } = engine(on, { [SETTINGS]: '{}' })
    const clock = mock.clock(on)
    let decision: string | undefined = 'unset'
    on('command.run', async (_, e) => {
      seen.ran.push(`/${e.command} ${e.args}`)
      decision = (await $.classic.PreModelSwitch(preModelSwitch(true))).permissionDecision

      return { text: 'Set effort level to low (saved as your default for new sessions)' }
    })

    await run($, via, 'cc-effort', 'low')
    await clock.settle()

    expect(seen.ran).toEqual(['/effort low'])
    expect(decision).toBeUndefined()
  })

  test(`/cc-model removes a model key the user settings never had (via ${via})`, async ($, on) => {
    const files: Record<string, string> = {}
    const { seen, model, save } = engine(on, files)
    const clock = mock.clock(on)
    on('command.run', (_, e) => {
      seen.ran.push(`/${e.command} ${e.args}`)
      model.id = 'claude-haiku-5-5'
      save({ model: e.args })

      return { text: 'ok' }
    })

    await run($, via, 'cc-model', 'haiku')
    await clock.settle()

    expect(seen.ran).toEqual(['/model haiku'])
    expect(JSON.parse(files[SETTINGS] ?? '')).toEqual({})
  })

  test(`/cc-model with no model shows usage and switches nothing (via ${via})`, async ($, on) => {
    const { seen } = engine(on, {})
    on('command.run', (_, e) => {
      seen.ran.push(e.command)

      return { text: 'ok' }
    })

    const { text } = await run($, via, 'cc-model')

    expect(text).toMatch(/Usage: \/cc-model <model>/)
    expect(text).toMatch(/claude-opus-5-5/)
    expect(seen.ran).toEqual([])
  })

  test(`/cc-effort sets the effort and keeps the saved effort settings (via ${via})`, async ($, on) => {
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

    await run($, via, 'cc-effort', 'low')
    await clock.settle()

    expect(seen.ran).toEqual(['/effort low'])
    expect(JSON.parse(files[SETTINGS] ?? '')).toEqual(saved)
    expect(seen.logs.join('\n')).toMatch(/low for this session only/)
  })

  test(`/cc-clear clears, then submits the rest as the person prompt (via ${via})`, async ($, on) => {
    const { seen } = engine(on, {})
    const clock = mock.clock(on)
    on('command.run', (_, e) => {
      seen.ran.push(`/${e.command} ${e.args}`.trim())

      return { text: '' }
    })

    await run($, via, 'cc-clear', 'summarise the open bugs')
    await clock.settle()

    expect(seen.ran).toEqual(['/clear'])
    expect(seen.prompts).toEqual(['summarise the open bugs'])
  })

  test(`/cc-clear submits a multi-line prompt whole (via ${via})`, async ($, on) => {
    const { seen } = engine(on, {})
    const clock = mock.clock(on)
    on('command.run', () => ({ text: '' }))

    await run($, via, 'cc-clear', 'line one\nline two')
    await clock.settle()

    expect(seen.prompts).toEqual(['line one\nline two'])
  })

  test(`/cc-clear clears, then runs a slash command (via ${via})`, async ($, on) => {
    const { seen } = engine(on, {})
    const clock = mock.clock(on)
    on('command.run', (_, e) => {
      seen.ran.push(`/${e.command} ${e.args}`.trim())

      return { text: '' }
    })

    await run($, via, 'cc-clear', '/review 12 --strict')
    await clock.settle()

    expect(seen.ran).toEqual(['/clear', '/review 12 --strict'])
    expect(seen.prompts).toEqual([])
  })

  test(`/cc-clear can chain into its own commands (via ${via})`, async ($, on) => {
    const files: Record<string, string> = { [SETTINGS]: '{}' }
    const { seen, save } = engine(on, files)
    const clock = mock.clock(on)
    on('command.run', (_, e) => {
      seen.ran.push(`/${e.command} ${e.args}`.trim())
      if (e.command === 'effort') save({ effortLevel: e.args })

      return { text: '' }
    })

    await run($, via, 'cc-clear', '/cc-effort high')
    await clock.settle()

    expect(seen.ran).toEqual(['/clear', '/effort high'])
    expect(JSON.parse(files[SETTINGS] ?? '')).toEqual({})
  })

  test(`/cc-clear with nothing after it only clears (via ${via})`, async ($, on) => {
    const { seen } = engine(on, {})
    const clock = mock.clock(on)
    on('command.run', (_, e) => {
      seen.ran.push(`/${e.command} ${e.args}`.trim())

      return { text: '' }
    })

    await run($, via, 'cc-clear')
    await clock.settle()

    expect(seen.ran).toEqual(['/clear'])
    expect(seen.prompts).toEqual([])
  })
}

test('a model switch the plugin did not start keeps the engine confirmation', async ($, on) => {
  engine(on, {})
  const result = await $.classic.PreModelSwitch(preModelSwitch(true))

  expect(result.permissionDecision).toBeUndefined()
})

test('a skill the mod does not own passes through to the engine', async ($, on) => {
  engine(on, {})

  const { text } = await $.skill.prompt({ skill: 'commit', text: 'Write a commit.' })

  expect(text).toBe('engine: Write a commit.')
})

test('a personal skill named like one of the plugin skills passes through', async ($, on) => {
  engine(on, {})

  const { text } = await $.skill.prompt({ skill: 'switch-model', text: 'Request: sonnet', source: 'userSettings' })

  expect(text).toBe('engine: Request: sonnet')
})

// Each skill's body carries this line above `Request:` for where its hook does not run.
const FALLBACK = [
  ['cc-model', '/cc-model <model>', 'sonnet'],
  ['cc-effort', '/cc-effort <low|medium|high|xhigh|max|auto>', 'high'],
  ['cc-clear', '/cc-clear [prompt | /command args]', '/review 12'],
] as const

test('a skill body with the fallback line above Request: parses the request unchanged', async ($, on) => {
  const { seen } = engine(on, { [SETTINGS]: '{}' })
  const clock = mock.clock(on)
  on('command.run', (_, e) => {
    seen.ran.push(`/${e.command} ${e.args}`.trim())

    return { text: '' }
  })

  const replies: string[] = []
  for (const [name, usage, args] of FALLBACK) {
    const fallback = `If this is all you received, the cc plugin's hooks did not run in this session: tell the person to type \`${usage}\` themselves and change nothing.`
    const { text } = await $.skill.prompt({ skill: `cc:${SKILL_OF[name]}`, text: `${fallback}\n\nRequest: ${args}`, source: 'plugin', pluginName: 'cc' })
    replies.push(text)
  }
  await clock.settle()

  expect(replies).toEqual([
    "Switching this session's model to sonnet, for this session only. Reply in one line saying so.",
    "Setting this session's effort to high, for this session only. Reply in one line saying so.",
    'Clearing the context, then running: /review 12. Reply in one line saying so.',
  ])
  expect(seen.ran).toEqual(['/model sonnet', '/effort high', '/clear', '/review 12'])
})

const REPLIES = [
  ['/cc-model with no model', 'cc-model', '', 'Model: claude-opus-5-5\nUsage: /cc-model <model>: an alias (opus, sonnet, haiku, …) or a full model id'],
  ['/cc-model <model>', 'cc-model', ' sonnet ', "Switching this session's model to sonnet, for this session only."],
  ['/cc-effort with no level', 'cc-effort', '', 'Usage: /cc-effort <low|medium|high|xhigh|max|auto>'],
  ['/cc-effort <level>', 'cc-effort', 'high', "Setting this session's effort to high, for this session only."],
  ['/cc-clear with no action', 'cc-clear', '', 'Clearing the context.'],
  ['/cc-clear <action>', 'cc-clear', '/review 12\nthen the rest', 'Clearing the context, then running: /review 12.'],
] as const

for (const [title, name, args, reply] of REPLIES) {
  test(`typed ${title} replies with the command's text`, async ($, on) => {
    engine(on, {})
    mock.clock(on)

    const { text } = await typed($, name, args)

    expect(text).toBe(reply)
  })
}
