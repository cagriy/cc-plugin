import type { EngineInterface, Register } from 'claude-code'

type Settings = Record<string, unknown>

// Interactive /model and /effort save their choice as the default for new
// sessions in these keys; each switch puts them back as they were.
const SAVED_KEYS = ['model', 'effortLevel', 'modelSettings'] as const

const MODEL_USAGE = 'Usage: /cc-model <model>: an alias (opus, sonnet, haiku, …) or a full model id'
const EFFORT_USAGE = 'Usage: /cc-effort <low|medium|high|xhigh|max|auto>'

// One deferred job at a time, so a settings snapshot never holds another
// switch's write.
let queue: Promise<void> = Promise.resolve()

// Set while this plugin's own /model runs: its cache confirmation is accepted,
// and the rebuild cost it was quoted is kept for the report.
let pendingSwitch: { requested: string; cacheUsd?: number } | undefined

// The built-in's answer when it switched; a refusal says why instead.
const CONFIRMED = /\bSet (model|effort level) to\b/

// A skill's hook cannot run a command inside the turn it is part of, so the
// work starts once the turn has answered.
function later($: EngineInterface, work: () => Promise<void>) {
  $.clock.after(0, () => {
    queue = queue.then(work).catch(error => $.ui.log(`failed: ${String(error)}`))
  })
}

async function settingsPath($: EngineInterface) {
  const dir = (await $.env.get('CLAUDE_CONFIG_DIR')) ?? `${await $.env.get('HOME')}/.claude`

  return `${dir}/settings.json`
}

// A missing file reads as empty; one that is not JSON as undefined, never written.
async function readSettings($: EngineInterface, path: string): Promise<Settings | undefined> {
  const text = await $.fs.read(path).catch(() => '{}')
  try {
    return JSON.parse(text) as Settings
  } catch {
    return undefined
  }
}

// Returns whether the built-in had saved anything.
async function restoreSaved($: EngineInterface, path: string, before: Settings) {
  const after = await readSettings($, path)
  if (after === undefined) return false
  const changed = SAVED_KEYS.filter(key => JSON.stringify(after[key]) !== JSON.stringify(before[key]))
  for (const key of changed) {
    if (key in before) after[key] = before[key]
    else delete after[key]
  }
  if (changed.length > 0) await $.fs.write(path, `${JSON.stringify(after, null, 2)}\n`)

  return changed.length > 0
}

async function switchForSession($: EngineInterface, command: 'model' | 'effort', args: string) {
  const path = await settingsPath($)
  const before = await readSettings($, path)
  const quote: { requested: string; cacheUsd?: number } = { requested: args }
  if (command === 'model') pendingSwitch = quote
  const { text } = await $.command.run({ command, args }).finally(() => {
    pendingSwitch = undefined
  })
  if (before === undefined) {
    $.ui.log(`${path} is not valid JSON; the built-in may have saved ${args} as your default.`)
    return
  }
  // Nothing saved may only mean the value was already the default.
  const saved = await restoreSaved($, path, before)
  if (!saved && !CONFIRMED.test(text ?? '')) return

  const value = command === 'model' ? await $.session.model() : args
  const cost = quote.cacheUsd === undefined ? '' : `; accepted the cache rebuild (~$${quote.cacheUsd.toFixed(2)})`
  $.ui.log(`${value} for this session only; saved default unchanged${cost}.`)
}

async function clearThen($: EngineInterface, action: string) {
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
  if (bare === 'cc-model' || bare === 'cc-effort') {
    if (args === '') $.ui.log(bare === 'cc-model' ? MODEL_USAGE : EFFORT_USAGE)
    else await switchForSession($, bare === 'cc-model' ? 'model' : 'effort', args)
    return
  }
  if (bare === 'cc-clear') return clearThen($, args)

  await $.command.run({ command: name, args })
}

// What follows `Request:` in the skill body, every line of it; nothing when no
// argument was given.
function requestOf(text: string) {
  const request = /^Request:([\s\S]*)$/m.exec(text)?.[1]?.trim() ?? ''

  return request === '$ARGUMENTS' ? '' : request
}

export const register: Register = on => {
  on('classic.PreModelSwitch', async ($, e, next) => {
    const result = await next(e)
    const pending = pendingSwitch
    // Not the picker, nor another /model typed while this one waited.
    const isOwn =
      pending !== undefined &&
      e.source === 'command' &&
      (e.requested_model ?? 'default').toLowerCase() === pending.requested.toLowerCase()
    if (!isOwn || result.permissionDecision === 'deny') return result
    if (e.prompt_cache_warm) pending.cacheUsd = e.estimated_cache_write_usd

    return { ...result, permissionDecision: 'allow' }
  }).catch(($, e, next) => next(e))

  on('skill.prompt', async ($, e, next) => {
    // A personal skill of the same name is not this plugin's.
    if (e.pluginName !== 'cc') return next(e)
    const name = e.skill.replace(/^cc:/, '')
    const request = requestOf(e.text)

    if (name === 'cc-model') {
      if (request === '') return { text: `Model: ${await $.session.model()}\n${MODEL_USAGE}` }
      later($, () => switchForSession($, 'model', request))

      return { text: `Switching this session's model to ${request}, for this session only. Reply in one line saying so.` }
    }
    if (name === 'cc-effort') {
      if (request === '') return { text: EFFORT_USAGE }
      later($, () => switchForSession($, 'effort', request))

      return { text: `Setting this session's effort to ${request}, for this session only. Reply in one line saying so.` }
    }
    if (name === 'cc-clear') {
      later($, () => clearThen($, request))

      return { text: request === '' ? 'Clearing the context. Reply in one line saying so.' : `Clearing the context, then running: ${request}. Reply in one line saying so.` }
    }

    return next(e)
  })
}
