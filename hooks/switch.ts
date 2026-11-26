import type { ClassicEventOf, ClassicResultOf, EngineInterface } from 'claude-code'
import { restore, snapshot, type RestoreOutcome } from './settings'

export type SwitchOutcome = { applied: boolean; output: string; restore: RestoreOutcome; cacheUsd?: number }

// Set while this plugin's own /model runs: its cache confirmation is accepted,
// and the rebuild cost it was quoted is kept for the report.
let pendingSwitch: { requested: string; cacheUsd?: number } | undefined

// The built-in's answer when it switched; a refusal says why instead.
const CONFIRMED = /\bSet (model|effort level) to\b/

export async function switchForSession($: EngineInterface, command: 'model' | 'effort', value: string): Promise<SwitchOutcome> {
  const snap = await snapshot($)
  const quote: { requested: string; cacheUsd?: number } = { requested: value }
  if (command === 'model') pendingSwitch = quote
  const run = await $.command
    .run({ command, args: value })
    .then(
      ({ text = '' }) => ({ output: text, isConfirmed: CONFIRMED.test(text) }),
      (error: unknown) => ({ output: error instanceof Error ? error.message : String(error), isConfirmed: false }),
    )
    .finally(() => {
      pendingSwitch = undefined
    })
  // A run can reject after the built-in saved, so the restore runs regardless.
  const restored = await restore($, snap)
  // Nothing saved may only mean the value was already the default.
  const applied = restored.kind === 'restored' || restored.kind === 'failed' || run.isConfirmed

  return { applied, output: run.output, restore: restored, cacheUsd: quote.cacheUsd }
}

function capValue(text: string) {
  return text.length > 120 ? `${text.slice(0, 119)}…` : text
}

export async function reportSwitch($: EngineInterface, command: 'model' | 'effort', value: string, outcome: SwitchOutcome) {
  if (outcome.restore.kind === 'invalid') {
    $.ui.log(`${outcome.restore.path} is not valid JSON; the built-in may have saved ${value} as your default.`)
    return
  }
  if (outcome.restore.kind === 'failed') {
    const changes = Object.entries(outcome.restore.changed).map(
      ([key, now]) => `${key} is now ${now === undefined ? 'absent' : capValue(JSON.stringify(now))}`,
    )
    $.ui.log(`cc: saved default changed and could not be restored (${outcome.restore.cause}): ${changes.join(', ')}.`)
    return
  }
  if (!outcome.applied) return

  const shown = command === 'model' ? await $.session.model() : value
  const cost = outcome.cacheUsd === undefined ? '' : `; accepted the cache rebuild (~$${outcome.cacheUsd.toFixed(2)})`
  $.ui.log(`${shown} for this session only; saved default unchanged${cost}.`)
}

export function acceptOwnSwitch(
  e: ClassicEventOf['classic.PreModelSwitch'],
  result: ClassicResultOf['classic.PreModelSwitch'],
): ClassicResultOf['classic.PreModelSwitch'] {
  const pending = pendingSwitch
  // Not the picker, nor another /model typed while this one waited.
  const isOwnSwitch =
    pending !== undefined &&
    e.source === 'command' &&
    (e.requested_model ?? 'default').toLowerCase() === pending.requested.toLowerCase()
  if (!isOwnSwitch || result.permissionDecision === 'deny') return result
  if (e.prompt_cache_warm) pending.cacheUsd = e.estimated_cache_write_usd

  return { ...result, permissionDecision: 'allow' }
}
