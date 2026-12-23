// the auto-handoff mod's state contract: the session's values. the project's
// auto-handoff setting persists in the plugin's store, not here
// (ProjectSetting).

// the project's auto-handoff setting, in the plugin's store under
// setting:<repository root>, which decides; the operator's flip, target or
// idle change writes it. older fields are ignored and are not written back.
// a project with no setting in the store follows the operator's default,
// { enabled } under default-setting (/auto-handoff default on|off), and is
// on without one. the setting in force is mirrored, in this shape, to
// setting.json in the project's folder of the mod's folder
// (<configuration folder>/auto-handoff/<repository root>/) for status
// lines: nothing reads that file to decide, and the mod writes it again
// whenever it differs.
export type ProjectSetting = {
  enabled: boolean
  // the operator's fixed context target in tokens, set with /auto-handoff
  // context-target <size>: the guidance's figure in place of the calibrated
  // one. absent for auto, and when the stored value is not a target.
  target?: number
  // false when the operator turned the idle handoff off with /auto-handoff
  // idle off; absent for on, the default, and for any other value.
  idle?: false
}

// a handoff's shape: compact, where the summary carries the
// conversation, or clear, where only the continuation and what is on disk
// carry over. claude picks it at each arm; the operator may name it.
export type HandoffShape = 'clear' | 'compact'

// who started a handoff: the operator, when the operator's /handoff started
// the arming turn (OperatorGrant), the arming turn is the one the retry of
// the operator's failed handoff started (PendingRetry), or the arming turn
// holds the operator's handoff (a re-arm, or one held over to it); otherwise
// claude.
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
  // the full path of the safety copy both prompts were saved to at arm time;
  // null when it could not be saved. kept, not worked out again: after a
  // clear the session goes on under a new id, and the copy keeps the old one.
  copy: string | null
  // the last turn end's compaction lost to queued input that started a turn
  // first ("a turn is in flight"), so the handoff waits for the end of that
  // turn. the loss counts as a failure. absent for a fresh arm; a re-arm in
  // the turn that won keeps it.
  isHeldOver?: boolean
  // the turn that won was told, on a tool result, that the handoff waits for
  // its end.
  isNoted?: boolean
  // a clear-shaped handoff that the mod compacts instead, and why, as the log
  // line's clause: a hand-back offers /compact, not the clear the mod refused,
  // and the continuation's header says why. absent for a fresh arm. a re-arm
  // as a clear in the turn that won keeps the held clear's reason, or takes
  // the hold-over's own when the held handoff was a compact; a re-arm as a
  // compact has none.
  compactingInstead?: string
  // armed in the turn the idle request started (IdleRequest): it compacts,
  // its continuation waits for the next input, and a failure is not
  // retried, because the operator is away.
  isIdle?: boolean
  // at the arm, the context was under a fresh context's measured size plus
  // the room the line's figure leaves (the margin at most), or either figure
  // was not known: a crossing of claude's own
  // counts toward the run (run). read at the arm, because the reading may be
  // gone by the crossing. absent otherwise.
  isSmall?: true
}

// the request the mod sent claude in place of Claude Code's idle
// compaction, once per idle stretch: the stretch ends when another turn
// starts. `turnId`: the turn the request started, bound once at turn.start;
// null until then.
export type IdleRequest = {
  turnId: string | null
}

// the operator typed /handoff. it is valid for the turn the command's own
// prompt starts, and for no turn that other input started: `turnId` null
// until that turn begins.
export type OperatorGrant = {
  turnId: string | null
  // the shape the operator named: /handoff clear or /handoff compact. absent
  // for a bare /handoff, which leaves the shape to claude.
  shape?: HandoffShape
  // the command's own prompt passed the mod's prompt hook on its way to
  // start a turn: the next main turn to start is that prompt's. absent
  // before then, and once the grant is bound.
  isEntering?: true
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
// the status line shows them; where Claude Code compacts on its own at a
// smaller size, `window` is that size, and `percent` is of it.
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
  // the id of the session whose turn verified it: every session of the
  // plugin shares the store, and a canary takes only its own session's record.
  verifiedIn?: string
  notedOn?: string
}

// a turn end in a turn that armed a handoff: the mod set a /goal's check
// aside, let another hook's block through, or saw no block.
export type StopSeen = 'dropped' | 'passed' | 'none'

// why the mod let a block through at a turn end with no background work
// running: the live /goal's own check, whose condition is not in the shape
// the mod sets aside ('own'), or a block it could not tell from the goal's
// check, as the goal's state could not be read from the transcript
// ('unread').
export type GoalPassed = 'own' | 'unread'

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
  // why that block passed, where the mod knows it is no change in Claude
  // Code; absent for any other block.
  passedAs?: GoalPassed
  // the last turn end had no background work running, so a /goal checked there.
  isQuiet: boolean
  // input was delivered into the turn after the last turn end.
  isInterjected: boolean
  // the turn went on after a turn end, and the mod said so.
  isAlerted: boolean
}

// the continuation of a handoff that crossed, until it reaches claude.
// other input queued at the crossing (a task's notification) can start the
// first turn after it, ahead of the continuation. that input then has it:
// beside its prompt, as the plugin's context, or, the operator's or the
// mod's own, in its row. the queued copy is not sent, or is dropped when it
// comes.
export type OwedContinuation = {
  // the continuation as the mod sends it: the header, then claude's prompt
  // between its tags. one kept by an earlier version has no tags, and is
  // sent as it was kept.
  text: string
  // the compaction is done, so a turn that starts now is the first after it.
  isCompacted: boolean
  // a row (the operator's, or the mod's own) carried it to that turn, or a
  // prompt, from any sender, took it as context.
  isGiven: boolean
  // a prompt took it as context and is still passing the hooks beneath the
  // mod: it is given only once that prompt entered, and given back if the
  // prompt does not enter; where that prompt is not the operator's, the mod
  // then makes up for a send that stood down for it. absent otherwise.
  isClaimed?: true
  // the mod's own copy holds it (isGiven is set too), past the point where
  // the mod's prompt hook could still drop that copy: no row and no prompt
  // carries it meanwhile. given back if the copy does not enter; the turn the
  // copy starts ends the record. absent otherwise.
  isSent?: true
  // the safety copy's full path (PendingHandoff.copy), so a session end
  // that comes before the continuation is sent can point to it. absent in
  // one set before this field existed.
  copy?: string | null
  // the idle handoff whose continuation this is, while nothing has sent it:
  // the end of a turn that started without it sends it, as a crossing does,
  // and takes this away; where that end stood down for input that is not the
  // operator's, that input's give-back does both. absent for any other
  // handoff, and once sent.
  idleHandoff?: PendingHandoff
  // the handoff whose continuation this is, kept for its whole life: a
  // reload that gives back a claim or a copy's hold, with no input kept on
  // its way, sends the continuation again with it, and so does the end of a
  // turn that failed (besideTurn). absent in one set before this field
  // existed.
  held?: PendingHandoff
  // a prompt that is not the operator's brought it to claude, beside it as
  // context: the id of the main turn that has it, null until that turn
  // started. if that turn ends in an error or a safety refusal, the mod sends
  // the continuation on its own. absent for any other carrier.
  besideTurn?: string | null
  // the mod owed it again after such a turn failed: once for each handoff, so
  // input that carries it after that marks no turn.
  isSentAgain?: true
}

// a resend of the continuation waiting for its time: the handoff, the
// continuation, the failures so far, and when it is due (epoch ms). kept in
// the session's state, so a reload of the mod, which drops its timers, arms
// it again at the session start that follows.
export type PendingResend = {
  held: PendingHandoff
  text: string
  count: number
  due: number
}

// the continuation a crossing left to input on its way (a prompt the hooks
// beneath the mod still held at the crossing's check): that input carries
// it, in its row or beside its prompt. kept for a reload, which loses the
// prompt hook that would see whether the input entered.
export type CarriedContinuation = {
  held: PendingHandoff
  text: string
}

// a clear crossing in flight: the continuation as the cleared conversation
// gets it, the goal to set again (null when none), the gauge's floor and the
// run, which the clear's reset of the session's state would lose, and the
// handoff's record, kept once the clear happens.
export type ClearCrossing = {
  held: PendingHandoff
  text: string
  goal: string | null
  floor: ContextFloor | null
  record: HandoffRecord | null
  // the run before this crossing (run); the cleared conversation adds this
  // crossing to it when it counts.
  run: number
}

// a clear crossing waiting for its /clear, and when it compacts instead
// (epoch ms). the crossing itself lives in a module variable, which outlives
// the clear; this copy is for a reload of the mod, which loses it.
export type ClearWait = {
  crossing: ClearCrossing
  due: number
}

// the version trip-wire's note for claude, due on the next main-thread tool result.
export type VersionNote = {
  version: string
  verifiedOn: string
}

// model requests' token counts as the API reports them, summed: uncached
// input, output, cache reads and cache writes.
export type TokenCounts = { input: number; output: number; read: number; write: number }

// token counts by model id (the API's id, read without a date or a [1m]
// mark), so each model is priced at its own weights.
export type Spend = { [model: string]: TokenCounts }

// one handoff of the project, as the plugin's store keeps it for auto
// calibration: the context it ended, its own cost, and the start of the
// context after it.
export type HandoffRecord = {
  // the crossing's time, epoch ms.
  at: number
  // how it crossed: a clear that compacted instead is a compact.
  shape: HandoffShape
  // the figure the system-prompt line gave in the context that ended.
  figure: number
  // the context's size at the crossing. a landing more than 100K under the
  // figure was not led by it (an early seam, or text that told claude to
  // hand off), so the landing gap leaves that handoff out, as it does the
  // idle and the operator's.
  landing: number
  // the main conversation's model requests in that context, and their tokens.
  requests: number
  spend: Spend
  // the context's growth per request; null under two requests.
  growth: number | null
  // the requests from the first handoff step of the turn that crossed.
  prep: Spend
  // the compaction's own request; none for a clear.
  summary: Spend
  // the next context's size at its first request; null until it runs.
  floor: number | null
  // the next context's requests before its first edit, the first always
  // included; null until its first request runs.
  recovery: Spend | null
  // the recovery is not whole: it holds the first request alone, because no
  // edit has ended it. the first edit takes the mark off; it stays when the
  // process ends first, or the context never edits. the handoff cost takes
  // such a recovery only where its shape has no whole one. absent for a whole
  // one, and in a record kept before this mark, which counts as whole.
  isPartial?: boolean
  // the handoff the idle request started (IdleRequest): it landed where the
  // context stood when the session went idle, not past the figure, so the
  // landing gap leaves it out. absent for any other, and in a record kept
  // before idle handoffs were marked.
  isIdle?: boolean
  // the operator started the handoff (PendingHandoff's `by`): it landed where
  // the operator chose, not past the figure, so the landing gap leaves it
  // out. absent for claude's, and in a record kept before the operator's
  // handoffs were marked, which counts as claude's: the store cannot tell
  // the two apart, and it leaves the last 20 as newer handoffs come.
  isOperators?: boolean
}

// the project's auto calibration, in the plugin's store.
export type Calibration = {
  // the last 20 handoffs, oldest first.
  records: HandoffRecord[]
  // the calibrated figure; null until a calculation set one. it is held to
  // the floor limit, not to the ceiling: the ceiling is the window's, and
  // each session clips the figure to its own window where it is used.
  figure: number | null
  // when the figure in force last changed: a calculation that moved it,
  // or the operator's /auto-handoff context-target; epoch ms. in auto, a
  // calculation stamps it when the figure moved on the window of the
  // session that ran it, held to that window's ceiling: in a project used
  // with two windows, it is exact for that window only.
  changedAt: number | null
  // the last calculation saw a subscription's rate-limit windows.
  isPlan?: boolean
}

// a model's list prices, US dollars per million tokens, as the pricing
// page gives them.
export type ModelPrice = { input: number; write5m: number; write1h: number; read: number; output: number }

// the prices auto weighs tokens with, in the plugin's store for all projects.
export type PriceBook = {
  models: { [model: string]: ModelPrice }
  // when they were read from the page, or the snapshot's date; epoch ms.
  at: number
  source: 'snapshot' | 'page'
  // the last fetch of the page, and why it failed; null for none. why
  // quotes at most 80 characters of the page, with no control characters
  // but tab and new line.
  tried: number | null
  failure: { at: number; why: string } | null
  // models the prices lack, and when a fetch was last tried for each.
  missing: { [model: string]: number }
  // models a refresh kept because the page no longer lists them, and where
  // each one's price came from: an earlier read of the page, or the
  // snapshot. every snapshot model is kept; of the others, at most 50.
  carried: { [model: string]: PriceSource }
}

// where prices came from: the page, read at `at`, or the snapshot.
export type PriceSource = { source: 'snapshot' | 'page'; at: number }

// the main conversation's model requests in this context, counted for the
// record of the handoff that ends it.
export type ContextMeter = {
  requests: number
  spend: Spend
  // the context's size at its first request and at its latest.
  first: number | null
  last: number | null
  // the latest request's model.
  model: string | null
  // the handoff's prep, from the first request of the turn `prepTurn` that
  // took a handoff step; null for none.
  prep: Spend | null
  prepTurn: string | null
  // the context compacted since: the next request starts a new count.
  isStale: boolean
  // the handoff this context follows, by its record's time, while its
  // recovery runs (until the first edit); null otherwise.
  after: number | null
  recovery: Spend
}

// the calibrated figure in force in this context, taken from the store
// when the context started; figure null for the bootstrap figure.
export type PinnedFigure = { figure: number | null }

// the context reminders given in this context: for each, the size that the
// context was counted against when it came, in tokens (the largest, where it
// came more than once), and 0 for one that has not come.
export type RemindersGiven = {
  at65: number
  // the last call.
  at70: number
}

// what the mod remembers of one model's auto-compact window: the size at
// which Claude Code compacts on its own, which the mod sets to the model's
// full window (checkWindow).
export type WindowNote = {
  // the mod's /autocompact ran and did not take effect: it is not run again.
  isNotHeld?: true
  // that was said, once Claude Code compacted at a smaller size.
  isNotHeldSaid?: true
  // it was said that the environment variable sets a smaller size.
  isEnvSaid?: true
}

// the notes by model id, for as long as the Claude Code process runs. a
// module variable keeps them across a /clear; this copy is for a reload of the
// mod, and the mod writes it again after a /clear.
export type WindowNotes = { [model: string]: WindowNote }

// a value added to PluginState below needs a line in the mod's session.end
// hook (sessionEnded), and one in the table of tests/session.test.ts, which
// holds that hook to this contract: tsc fails until the table names it.
declare module 'claude-code' {
  interface PluginState {
    'auto-handoff': {
      pending: PendingHandoff | null
      // version binding for a cancel waiting on the setting or permission rules.
      cancelBinding: null
      // the operator typed /handoff.
      grant: OperatorGrant | null
      // the running main turn's id, from turn.start; null between turns.
      turn: string | null
      // failed handoff attempts in a row since the last one that crossed.
      failures: number | null
      // the retry the mod asked for.
      retry: PendingRetry | null
      floor: ContextFloor | null
      // the context reminders already given in this context; null for none.
      reminded: RemindersGiven | null
      // what the mod saw at the turn ends of a turn that armed a handoff.
      watch: GoalWatch | null
      // the version trip-wire's note, due once on a main-thread tool result.
      tripwire: VersionNote | null
      // no reading since the conversation was compacted or cleared: the
      // figure Claude Code still holds is from before, so the gauge shows none.
      unread: boolean | null
      // this session already logged that the reading's file could not be written.
      readingLogged: boolean | null
      // this session already logged that the setting file for status lines
      // could not be written.
      settingLogged: boolean | null
      // the continuation of the handoff that crossed, until it reaches claude.
      owed: OwedContinuation | null
      // a message for claude held back while a main turn ran.
      message: PendingMessage | null
      // the request to hand off in place of an idle compaction, in this idle
      // stretch.
      idle: IdleRequest | null
      // this context's model requests, for the record of its handoff.
      meter: ContextMeter | null
      // the calibrated figure in force in this context; null until read.
      pinned: PinnedFigure | null
      // a resend of the continuation waiting for its time.
      resend: PendingResend | null
      // the continuation left to input on its way.
      carrying: CarriedContinuation | null
      // a clear crossing waiting for its /clear.
      clearWait: ClearWait | null
      // claude's own handoffs that each freed little room since the
      // operator's last input; carried across a handoff's own clear
      // (ClearCrossing). null for none.
      run: number | null
      // the models whose auto-compact window the mod could not set.
      windowNotes: WindowNotes | null
      // the continuation went with a /goal set again after a clear, and no
      // main turn of the cleared conversation has started: for a reload of the
      // mod, as no record (owed) holds that continuation.
      undelivered: true | null
    }
  }
}
