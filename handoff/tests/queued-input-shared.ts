// helpers that the queued-input test files share.
import { expect } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { Seen } from './harness'
import { NEXT, HEADER, session, arm, begin, end, flush, OPERATOR, prompt, refuse, refusals } from './harness'

export const PEER = 'a message from another session'

export const HELD = 'waits for the end of this turn'

export const CONTINUATION = `${HEADER} What follows is the continuation prompt you wrote for yourself before the compaction:\n\n${NEXT}`

export const SECOND = 'continue with module gamma'


// the arming turn ends, and its compaction is refused as in flight: input
// queued as it ended started a turn first. that turn begins after the
// refusal here; its id comes back.
export async function lose($: Engine, seen: Seen): Promise<string> {
  await refuse($)
  const turnId = await begin($)
  await arm($)
  await end($, turnId)
  await flush($)
  expect(refusals(seen)).toBe(1)
  return begin($, PEER)
}


// a prompt the engine dequeued as a turn ends, which will start the next
// turn: the mod's prompt hook began, and the slow hooks beneath hold it until
// the test opens its gate. its turn.start comes after the gate.
export function onItsWayNow($: Engine, seen: Seen, text: string): () => void {
  let open = () => {}
  seen.gates.set(text, new Promise<void>(resolve => (open = resolve)))
  void prompt($, OPERATOR, text)
  return () => open()
}


export const TYPED = 'Reply with the single word TYPED.'

export const TYPED_DROPPED = 'DROP: a prompt a hook beneath refuses'
