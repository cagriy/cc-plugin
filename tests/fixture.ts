import type { CommandSpec, On, RegisteredToolSpec } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { mock } from 'claude-code/testing'

export const SETTINGS = '/cfg/settings.json'

// Stands in for the engine beneath the plugin: a settings file in memory, the
// built-in /model and /effort writing to it as an interactive session does,
// and a record of every command, prompt, transcript line, settings read and
// registered command or tool. `writeDenied` refuses every settings write with
// that reason; `modelDenied` refuses reading the session model; `denyRegister`
// refuses registering that name; `commands` are the names the command list
// holds, and without them listing rejects.
export function engine(
  on: On,
  files: Record<string, string>,
  options: { writeDenied?: string; modelDenied?: string; denyRegister?: string; commands?: readonly string[] } = {},
) {
  const seen = {
    ran: [] as string[],
    prompts: [] as string[],
    logs: [] as string[],
    reads: [] as string[],
    registered: [] as CommandSpec[],
    tools: [] as RegisteredToolSpec[],
  }
  const model = { id: 'claude-opus-5-5' }
  const save = (patch: Record<string, unknown>) => {
    const old = files[SETTINGS] === undefined ? {} : JSON.parse(files[SETTINGS])
    files[SETTINGS] = JSON.stringify({ ...old, ...patch }, null, 2)
  }

  mock.env(on, { CLAUDE_CONFIG_DIR: '/cfg' })
  on('fs.read', (_, e) => {
    seen.reads.push(e.path)
    const text = files[e.path]

    return text === undefined ? { deny: `ENOENT: ${e.path}` } : { value: text }
  })
  on('fs.write', (_, e) => {
    if (options.writeDenied !== undefined) return { deny: options.writeDenied }
    files[e.path] = e.text

    return { value: undefined }
  })
  on('session.model', () => (options.modelDenied === undefined ? { value: model.id } : { deny: options.modelDenied }))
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
  on('tool.register', (_, e) => {
    if (e.name === options.denyRegister) return { deny: 'blocked' }
    seen.tools.push(e)

    return { value: { tool: `mcp__cc__${e.name}` } }
  })
  const { commands } = options
  if (commands !== undefined) {
    on('command.list', () => ({ value: commands.map(name => ({ name, description: '', source: 'plugin' as const })) }))
  }

  return { seen, model, save }
}

// Each typed command's model-invoked skill. The names differ because the engine
// refuses to register a command whose name one of the plugin's skills holds.
export const SKILL_OF = { 'cc-model': 'switch-model', 'cc-effort': 'set-effort', 'cc-clear': 'clear-and-run' } as const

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

// A call of the relaunch tool as the model makes one; `agentId` names the
// subagent's loop it came from. A refusal is a deny, which the model reads as
// an error result. The engine takes a registered tool's result only as a
// string, an array of content blocks or nothing, and the mocked engine does not
// check, so this does.
export async function relaunch($: Engine, input: { command?: unknown; model?: unknown; effort?: unknown; agentId?: string }) {
  const answer = await $.tool.call({ tool: 'mcp__cc__relaunch', ...input })
  if (typeof answer.deny === 'string') return { text: answer.deny, isError: true }
  if (typeof answer.result !== 'string') throw new Error(`result the engine would refuse: ${JSON.stringify(answer.result)}`)

  return { text: answer.result, isError: false }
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
