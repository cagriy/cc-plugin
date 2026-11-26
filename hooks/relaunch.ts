import type { EngineInterface } from 'claude-code'
import { later, messageOf } from './jobs'
import { displayCommand, parseRelaunch, queuedLine, type RelaunchPlan } from './request'
import { reportSwitch, switchForSession } from './switch'
import { isOwn, runOwn } from './typed'

const ALREADY_QUEUED = 'cc: refused — a relaunch is already queued'

// Set from the moment a call is accepted until its relaunch has run, whatever
// the outcome.
let relaunchQueued = false

export async function answerRelaunch($: EngineInterface, e: { agentId?: string } & Record<string, unknown>): Promise<string> {
  if (e.agentId !== undefined) return 'cc: refused — main session only'
  if (relaunchQueued) return ALREADY_QUEUED
  const parsed = parseRelaunch(e)
  if ('refusal' in parsed) return parsed.refusal
  const { plan } = parsed
  if (!isOwn(plan.name) && !(await isListed($, plan.name))) return `cc: refused — unknown command /${plan.name}`
  // Another call can be accepted while this one waited on the command list.
  if (relaunchQueued) return ALREADY_QUEUED
  relaunchQueued = true
  later($, () => runRelaunch($, plan))

  return queuedLine(plan)
}

// A list that cannot be read lets the call through; the could-not-run line is
// then the backstop.
async function isListed($: EngineInterface, name: string) {
  const wanted = name.toLowerCase()
  const commands = await $.command.list().catch(() => undefined)

  return commands === undefined || commands.some(command => command.name.toLowerCase() === wanted)
}

export async function runRelaunch($: EngineInterface, plan: RelaunchPlan): Promise<void> {
  const shown = displayCommand(plan.command)
  try {
    await relaunchSteps($, plan, shown)
  } catch (error) {
    $.ui.log(`cc: relaunch failed (${messageOf(error)}); it was meant to run: ${shown}`)
  } finally {
    relaunchQueued = false
  }
}

async function relaunchSteps($: EngineInterface, plan: RelaunchPlan, shown: string) {
  try {
    await $.command.run({ command: 'clear' })
  } catch (error) {
    $.ui.log(`cc: relaunch abandoned — the clear failed (${messageOf(error)}). Run it yourself: ${shown}`)
    return
  }
  if (plan.model !== undefined) await switchOrSay($, 'model', plan.model)
  if (plan.effort !== undefined) await switchOrSay($, 'effort', plan.effort)
  try {
    // This plugin's own commands skip its own hook when it runs them, so they run here.
    if (isOwn(plan.name)) await runOwn($, plan.name.replace(/^cc:/, ''), plan.args)
    else await $.command.run({ command: plan.name, args: plan.args })
  } catch (error) {
    $.ui.log(`cc: could not run ${shown} — ${messageOf(error)}.`)
  }
}

// A typed switch leaves a refusal to the built-in's own output; a relaunch
// runs unattended, so it names it.
async function switchOrSay($: EngineInterface, command: 'model' | 'effort', value: string) {
  const outcome = await switchForSession($, command, value)
  if (!outcome.applied) $.ui.log(`cc: ${command} ${value} was refused: ${outcome.output.split(/\r?\n/, 1)[0]}.`)
  await reportSwitch($, command, value, outcome)
}
