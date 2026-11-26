import type { EngineInterface } from 'claude-code'

type Settings = Record<string, unknown>

// Interactive /model and /effort save their choice as the default for new
// sessions in these keys; each switch puts them back as they were.
const SAVED_KEYS = ['model', 'effortLevel', 'modelSettings'] as const

type Snapshot = { path: string; before: Settings | undefined }

export type RestoreOutcome =
  | { kind: 'unchanged' }
  | { kind: 'restored' }
  | { kind: 'invalid'; path: string }
  | { kind: 'failed'; changed: Record<string, unknown>; cause: string }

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

export async function snapshot($: EngineInterface): Promise<Snapshot> {
  const path = await settingsPath($)

  return { path, before: await readSettings($, path) }
}

export async function restore($: EngineInterface, snap: Snapshot): Promise<RestoreOutcome> {
  const { path, before } = snap
  if (before === undefined) return { kind: 'invalid', path }
  const after = await readSettings($, path)
  if (after === undefined) return { kind: 'unchanged' }
  const keys = SAVED_KEYS.filter(key => JSON.stringify(after[key]) !== JSON.stringify(before[key]))
  if (keys.length === 0) return { kind: 'unchanged' }
  const changed = Object.fromEntries(keys.map(key => [key, after[key]]))
  for (const key of keys) {
    if (key in before) after[key] = before[key]
    else delete after[key]
  }
  try {
    await $.fs.write(path, `${JSON.stringify(after, null, 2)}\n`)
  } catch (error) {
    return { kind: 'failed', changed, cause: error instanceof Error ? error.message : String(error) }
  }

  return { kind: 'restored' }
}
