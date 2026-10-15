// the auto-handoff mod's state contract: the session's values. the project's
// auto-handoff setting persists in a file, not here (ProjectSetting).

// the project's auto-handoff setting, in
// <repository root>/.claude/state/auto-handoff/setting.json, and a backup of
// it in the plugin's store, which decides when the file is missing. with
// neither, a setting under the plugin's old name, in
// .claude/state/self-handoff/setting.json, carries over once. a project with
// none, or a file that does not read, is on.
export type ProjectSetting = {
  enabled: boolean
  // the operator's context target in tokens, set with /auto-handoff
  // context-target: the guidance's figure in place of the default. absent
  // for the default, and when the file's value is not a target.
  target?: number
}

// a handoff's shape: compact, where the summary carries the
// conversation, or clear, where only the continuation and what is on disk
// carry over. claude picks it at each arm; the operator may name it.
export type HandoffShape = 'clear' | 'compact'

// who started a handoff: the operator, when the operator's /handoff started
// the arming turn (OperatorGrant), or the arming turn is the one the retry of
// the operator's failed handoff started (PendingRetry); otherwise claude.
export type Initiator = 'operator' | 'claude'

// the handoff the model armed, held until the arming turn ends. it crosses
// only at the end of the turn that armed it.
export type PendingHandoff = {
  // null for a clear that gave none: if the mod compacts instead, it
  // compacts without one.
  retentionHint: string | null
  continuationPrompt: string
  shape: HandoffShape
  // the operator named the shape (/handoff clear or /handoff compact), so a
  // re-arm or a retry in the operator's turn keeps it.
  isShapeNamed?: boolean
  by: Initiator
  // the main turn that armed it; null when no turn.start was seen. for a
  // handoff held over (isHeldOver), the turn that won the turn end; null until
  // that turn's turn.start is seen.
  turnId: string | null
  // both prompts were saved to this session's safety copy at arm time.
  isSaved: boolean
  // the last turn end's compaction lost to queued input that started a turn
  // first ("a turn is in flight"), so the handoff waits for the end of that
  // turn. the loss counts as a failure. absent for a fresh arm.
  isHeldOver?: boolean
  // the turn that won was told, on a tool result, that the handoff waits for
  // its end.
  isNoted?: boolean
  // a clear-shaped handoff that the mod compacts instead, and why, as the log
  // line's clause: a hand-back offers /compact, not the clear the mod refused,
  // and the continuation's header says why. absent for a fresh arm.
  compactingInstead?: string
}

// the operator typed /handoff. it is valid for the turn the command starts:
// `turnId` null until that turn begins.
export type OperatorGrant = {
  turnId: string | null
  // the shape the operator named: /handoff clear or /handoff compact. absent
  // for a bare /handoff, which leaves the shape to claude.
  shape?: HandoffShape
}

// a retry the mod asked for and has not yet seen through.
export type PendingRetry = {
  // the failed handoff's payloads, for the hand-back at the limit. when the
  // operator asked for it, its permission passes to the turn the message
  // starts, and to no other.
  held: PendingHandoff
  // the message that asks for the retry. the mod knows its own message by
  // this text, and the turn the message starts by the text that turn
  // proceeds with.
  text: string
  // when the message is due (epoch ms); null once it was submitted.
  due: number | null
  // the turn the message started, bound once at turn.start; null until then.
  turnId: string | null
  // the failure that led here was a safety refusal.
  wasRefusal: boolean
  // the message came due while a main turn ran, so it was not submitted: it
  // rides on that turn's next main-thread tool result, or goes at that turn's
  // end.
  isDueNow?: boolean
}

// a message for claude that came due while a main turn ran, or while one was
// about to start: it rides on that turn's next main-thread tool result, or
// goes at that turn's end, or, when no turn starts, from a timer.
export type PendingMessage = {
  text: string
  // what the log calls the message.
  what: string
  // the handoff whose next step goes in the prompt box if the message, sent
  // as a turn of its own, does not enter; null for none.
  fill: { held: PendingHandoff; hasCompacted: boolean } | null
}

// what a fresh context here starts at, in tokens: the first reading
// after a compaction. the system-prompt line shows
// `shown`, which moves only at a compaction, so the line stays the same
// within a context and keeps the prompt cache.
export type ContextFloor = {
  shown: number | null
  measured: number | null
  // a reading is wanted: the context compacted since the last.
  isAwaiting: boolean
}

// the context gauge's reading: Claude Code's own figures for the window, as
// the status line shows them.
export type ContextReading = {
  tokens: number
  window: number
  // a whole percentage, 0 to 100.
  percent: number
}

// the path a /goal's check takes to the mod, as the plugin's store keeps
// it: the Claude Code version on which setting the check aside last ended a
// turn (verifiedAt: epoch ms, 0 for the version this code was built on), and
// the version claude was last told is not yet verified.
export type GoalPath = {
  verifiedOn: string
  verifiedAt: number
  notedOn?: string
}

// a turn end in a turn that armed a handoff: the mod set a /goal's check
// aside, let another hook's block through, or saw no block.
export type StopSeen = 'dropped' | 'passed' | 'none'

// what the mod saw at the turn ends of the turn that armed a handoff, from
// its first arm to its end.
export type GoalWatch = {
  turnId: string
  // turn ends seen.
  stops: number
  // /goal checks set aside.
  dropped: number
  // what the last turn end held; null before the first.
  last: StopSeen | null
  // the start of the block the mod let through at the last turn end.
  passed: string | null
  // the last turn end had no background work running, so a /goal checked there.
  isQuiet: boolean
  // input was delivered into the turn after the last turn end.
  isInterjected: boolean
  // the turn went on after a turn end, and the mod said so.
  isAlerted: boolean
}

// the continuation of a handoff that crossed, until it reaches claude.
// other input queued at the crossing (a task's notification) can start the
// first turn after it, and the continuation then waits behind that turn. so
// the row of that input carries it, and the queued copy is not sent, or is
// dropped when it comes.
export type OwedContinuation = {
  // the continuation as the mod sends it: the header, then claude's prompt.
  text: string
  // the compaction is done, so a turn that starts now is the first after it.
  isCompacted: boolean
  // the row of other input carried it to that turn.
  isGiven: boolean
}

// the version trip-wire's note for claude, due on the next main-thread tool result.
export type VersionNote = {
  version: string
  verifiedOn: string
}

// a value added to PluginState below needs a line in the mod's session.end
// hook (sessionEnded), and one in the table of tests/session.test.ts, which
// holds that hook to this contract: tsc fails until the table names it.
declare module 'claude-code' {
  interface PluginState {
    'auto-handoff': {
      pending: PendingHandoff | null
      // the operator typed /handoff.
      grant: OperatorGrant | null
      // the running main turn's id, from turn.start; null between turns.
      turn: string | null
      // failed handoff attempts in a row since the last one that crossed.
      failures: number | null
      // the retry the mod asked for.
      retry: PendingRetry | null
      // this session already logged that the setting file is damaged.
      damageLogged: boolean | null
      // this session already logged that the old name's setting could not be
      // saved under the new name.
      carryLogged: boolean | null
      floor: ContextFloor | null
      // the context reminder already given in this context: 65 or 70.
      reminded: number | null
      // what the mod saw at the turn ends of a turn that armed a handoff.
      watch: GoalWatch | null
      // the version trip-wire's note, due once on a main-thread tool result.
      tripwire: VersionNote | null
      // no reading since the conversation was compacted or cleared: the
      // figure Claude Code still holds is from before, so the gauge shows none.
      unread: boolean | null
      // this session already logged that the reading's file could not be written.
      readingLogged: boolean | null
      // this session already logged that the switch's file could not be written.
      switchLogged: boolean | null
      // the continuation of the handoff that crossed, until it reaches claude.
      owed: OwedContinuation | null
      // a message for claude held back while a main turn ran.
      message: PendingMessage | null
    }
  }
}
