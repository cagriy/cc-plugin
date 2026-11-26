import type { EngineInterface } from 'claude-code'

// One deferred job at a time, so a settings snapshot never holds another
// switch's write.
let queue: Promise<void> = Promise.resolve()

// A skill's hook cannot run a command inside the turn it is part of, so the
// work starts once the turn has answered.
export function later($: EngineInterface, work: () => Promise<void>) {
  $.clock.after(0, () => {
    queue = queue.then(work).catch(error => $.ui.log(`failed: ${String(error)}`))
  })
}

export function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}
