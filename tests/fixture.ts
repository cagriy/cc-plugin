import type { CommandSpec, On } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { mock } from 'claude-code/testing'

export const SETTINGS = '/cfg/settings.json'

// Stands in for the engine beneath the plugin: a settings file in memory, the
// built-in /model and /effort writing to it as an interactive session does,
// and a record of every command, prompt, transcript line and registered
// command. `writeDenied` refuses every settings write with that reason;
// `denyRegister` refuses registering that name.
export function engine(on: On, files: Record<string, string>, options: { writeDenied?: string; denyRegister?: string } = {}) {
  const seen = { ran: [] as string[], prompts: [] as string[], logs: [] as string[], registered: [] as CommandSpec[] }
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
    if (options.writeDenied !== undefined) return { deny: options.writeDenied }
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
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => {
    if (e.name === options.denyRegister) return { deny: 'blocked' }
    seen.registered.push(e)

    return { value: { command: e.name } }
  })

  return { seen, model, save }
}

// A skill run as the person typed it: the body's `Request: $ARGUMENTS` line.
export function skill($: Engine, name: string, args = '') {
  return $.skill.prompt({
    skill: `cc:${name}`,
    text: `Request: ${args}`,
    source: 'plugin',
    pluginName: 'cc',
  })
}

// A command run as the person typed it at the prompt.
export function typed($: Engine, name: string, args = '') {
  return $.command.run({ command: name, args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
}

export function preModelSwitch(isWarm: boolean) {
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
