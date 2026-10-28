import type {
  AgentInfo, ApiContentBlock, ClassicResultOf, EngineInterface, FsEntry, FsStat, Hook, MatchedHook, ModelUsage, Register, SessionCompactInput,
  SessionContextUsage, SessionRateLimit, Timer, TurnStepResult,
} from 'claude-code'
import type {
  Calibration, CarriedContinuation, ClearCrossing, ClearWait, ContextFloor, ContextMeter, ContextReading, GoalPath, GoalWatch, HandoffRecord,
  HandoffShape, ModelPrice, OwedContinuation, PendingHandoff, PendingMessage, PendingResend, PendingRetry, PriceBook, PriceSource,
  ProjectSetting, Spend,
} from '../types'

// auto-handoff: claude hands itself off across a compaction. the model arms
// a handoff by calling the tool with two payloads, and ends its turn. when
// that main turn ends normally, this mod compacts the session with the
// retention hint, then submits the continuation prompt as the next turn.
// other input queued at the crossing (a task's notification) can start the
// first turn after it, ahead of the continuation: that input's row then
// carries the continuation, and the queued copy is dropped when it comes.
//
// the tool only ARMS. compaction rejects while a turn runs, and the model
// is still inside its tool call when the tool answers. a second call in the
// same turn replaces the payloads; the arm crosses only at the end of the
// turn that armed it.
//
// a handoff has a shape: compact, as above, or clear. claude picks it
// at each arm; the operator may name it (/handoff clear, /handoff compact).
// a clear-shaped handoff requests /clear at its turn end, and the cleared
// conversation gets the continuation as its first prompt; under a /goal, the
// mod sets the goal again with the condition of the transcript's latest goal
// record, and the continuation rides with the goal's first turn. the mod
// clears only when it can see that nothing a clear would lose is at stake
// (input on its way, delegated work running, plan mode, a goal it cannot
// read); otherwise it compacts, and says why in one line.
//
// a failure before compaction is retried: the mod tells claude why, and
// claude calls the tool again, up to 10 failures in a row, spaced out so a
// short outage passes. a turn that ended in an error is compacted
// anyway, which cures the context limit, unless the turn's own last tool
// results fill the window: then no compaction can, nothing is retried, and
// the prompts go back to the operator. a safety refusal gets one rewrite.
// a continuation that does not enter is sent again under the same limit.
// input queued as the arming turn ends can start a turn first, and the
// compaction then cannot run: the handoff waits for the end of that turn, and
// the loss counts as a failure. a message for claude is not submitted
// while a main turn runs, while a prompt is on its way, or from a turn end: it
// rides on the next turn's tool result, or goes a few seconds later, once no
// turn runs. a timer that fires between a turn end and the start of a turn the
// engine dequeued there (tens of milliseconds) can still submit one, which
// then waits behind that turn (not seen live). Esc is never retried. at the limit, or on Esc, the prompts go
// back to the operator in the transcript; the prompt box gets the next step
// only when it is empty and nothing else will act on it. a safety copy of
// both is saved at arm time, one per session, for the operator only.
//
// who asked: a handoff is the operator's when the operator typed /handoff
// (the handoff skill as a slash command) and the arming turn is the one that
// command started, or when the arming turn is the one the mod's retry
// message for the operator's failed handoff started, or when the arming
// turn already holds the operator's handoff (a re-arm, as in the turn that
// won a turn end). nothing else counts: not the words of a prompt, and not
// anything claude says.
//
// auto-handoff: whether claude hands off on its own. the operator turns it
// on or off with /auto-handoff on|off, and /auto-handoff status shows it,
// per project (the repository, worktrees included). it is kept in the
// project's .claude/state/auto-handoff/ until the operator flips it, with a
// backup in the plugin's store for when the file is deleted; a project with
// no setting is on. a setting kept under the plugin's old name,
// self-handoff, carries over once. off denies claude's own handoffs, and
// cancels one already armed; the operator's /handoff always runs. the same
// setting keeps the operator's fixed context target, set with
// /auto-handoff context-target <size>. with none (context-target auto, the
// mode a fresh install starts in), the mod calibrates the figure itself
// from the project's own handoffs (auto calibration, below), and
// /auto-handoff metrics shows how.
//
// the idle handoff: when Claude Code is about to compact the session because
// it has been idle (before its prompt cache expires), the mod holds that
// compaction back and asks claude to hand off in its place, so the summary
// keeps what claude chooses. that handoff compacts, and its continuation
// waits for the operator's next input. once per idle stretch; with
// auto-handoff on, and the operator's /auto-handoff idle on (the default).
// with either off, the idle compaction runs as Claude Code's own.
//
// a /goal: while one is not met, its check at each turn end sends claude
// back to work, so an armed handoff could not cross. at the end of a turn
// that armed a handoff, the mod sets the goal's check aside, and the goal
// checks again after the crossing. that path is not documented, so the mod
// watches it: a turn that goes on anyway is noted in the transcript, in a
// record in the mod's folder and to claude, and a session on a Claude Code
// version the path was not verified on says so.
//
// context size: the mod enforces no threshold, because claude's judgment of
// the work decides the moment. the system-prompt line
// states the guidance (around the calibrated figure, 400K tokens until there
// is one, or the operator's fixed target; 65% of the window as the
// ceiling) and what a fresh context here starts at,
// measured after a compaction. at 65% and at 70% a note rides on a
// main-thread tool result, once each per context.
//
// the mod is also the session's context gauge. each main-thread prompt
// carries a [Context gauge] line with the reading, the context tool reads it
// on demand, and each main turn end writes it to a file in the mod's folder
// for shell readers. the figures are Claude Code's own, the status line's.
// they count the input of the last response, so a compaction or a /clear
// leaves none for the new context until its next response. from the moment a
// compaction starts, and from a /clear, the gauge says there is no reading,
// whatever the engine reports then, until a response gives one: it never
// shows the old figure, not even on a prompt sent while the compaction runs.
//
// the plugin answers its own tools, which skips the permission system, so
// each tool asks $.tool.check first and obeys a deny. sessions without a
// person at the prompt (claude -p, the sdk) get none of this.

// -- names, limits and the session's state --

const TOOL = 'mcp__auto-handoff__handoff'
const CONTEXT_TOOL = 'mcp__auto-handoff__context'
const pending = { plugin: 'auto-handoff', key: 'pending' } as const
const grant = { plugin: 'auto-handoff', key: 'grant' } as const
const turn = { plugin: 'auto-handoff', key: 'turn' } as const
const failures = { plugin: 'auto-handoff', key: 'failures' } as const
const retry = { plugin: 'auto-handoff', key: 'retry' } as const
const damageLogged = { plugin: 'auto-handoff', key: 'damageLogged' } as const
const carryLogged = { plugin: 'auto-handoff', key: 'carryLogged' } as const
const floor = { plugin: 'auto-handoff', key: 'floor' } as const
const reminded = { plugin: 'auto-handoff', key: 'reminded' } as const
const watch = { plugin: 'auto-handoff', key: 'watch' } as const
const tripwire = { plugin: 'auto-handoff', key: 'tripwire' } as const
const unread = { plugin: 'auto-handoff', key: 'unread' } as const
const readingLogged = { plugin: 'auto-handoff', key: 'readingLogged' } as const
const switchLogged = { plugin: 'auto-handoff', key: 'switchLogged' } as const
const owed = { plugin: 'auto-handoff', key: 'owed' } as const
const message = { plugin: 'auto-handoff', key: 'message' } as const
const idle = { plugin: 'auto-handoff', key: 'idle' } as const
const meter = { plugin: 'auto-handoff', key: 'meter' } as const
const pinned = { plugin: 'auto-handoff', key: 'pinned' } as const
const resendWait = { plugin: 'auto-handoff', key: 'resend' } as const
const carrying = { plugin: 'auto-handoff', key: 'carrying' } as const
const clearWait = { plugin: 'auto-handoff', key: 'clearWait' } as const
// the mod's own folder beneath the project root; it ignores itself in git.
const FOLDER = '.claude/state/auto-handoff'
const SETTING = `${FOLDER}/setting.json`
// the switch as the mod last read it, for the status line's dot.
const SWITCH = `${FOLDER}/switch.json`
// the setting file under the plugin's old name. the plugin's store is the
// plugin's own by name, so the old backup stays with the old name.
const OLD_SETTING = '.claude/state/self-handoff/setting.json'
// the retention hint's cap, in characters. the continuation prompt has none:
// it is all the next context gets from claude.
const HINT_MAX = 4000
// the first line of the instructions of each compaction that the mod starts.
// a held-over crossing compacts right after the turn that won, so the
// conversation ends on a request the session has answered. told only the
// hint, a haiku summarizer answered that request again in place of the
// summary, 11 of 11 times; with this line, it wrote the summary 3 of 3 (measured live).
const NOT_FOR_YOU = "The conversation's last request was for the session, not for you: do not answer it. Write the summary."
// a handoff's shapes.
const SHAPES: ReadonlySet<string> = new Set<HandoffShape>(['clear', 'compact'])
// background work a clear keeps (probes of what a /clear ends): a background shell
// command, and a Monitor, which the Stop input lists as a shell too. any
// other kind in that list (a subagent, a workflow, a teammate, an MCP task, a
// kind the mod does not know) makes the handoff compact instead: a clear can
// end it, or lose the step it is in the middle of.
const KEPT_BY_CLEAR: ReadonlySet<string> = new Set(['shell', 'monitor'])
// the latest goal record of a transcript. a transcript can be far past
// the 4 MiB a $.fs.read takes, so grep finds the record rows and tail keeps
// the last; an unreadable file exits 3. the patterns' quotes are the row's
// own: inside a JSON string they are escaped, so text that quotes a record
// never matches. the latest row of any shape that names the goal_status
// type must be the latest record row; when it is not, the format moved, and
// the script exits 4.
const GOAL_RECORD_ROW = '"attachment":{"type":"goal_status"'
const GOAL_TYPE = '"type":"goal_status"'
const LAST_GOAL_RECORD =
  '[ -r "$2" ] || exit 3; last=$(grep -F -- "$1" "$2" | tail -n 1); ' +
  '[ "$last" = "$(grep -F -- "$3" "$2" | tail -n 1)" ] || exit 4; printf \'%s\\n\' "$last"'
// the mark that the next SessionStart "clear" is a handoff's, for a
// SessionStart hook of the operator's own that wants to tell the two apart;
// an operator's own /clear leaves none. it holds the time it was written.
const CLEARED_MARK = `${FOLDER}/cleared-for-handoff.json`
// the terminal draws only the first 2000 characters of a logged row (Claude
// Code 2.1.296), so a prompt's longer line goes to the transcript in rows of
// that size.
const ROW_MAX = 2000
// the hooks docs cap a settings hook's additionalContext string at 10,000
// characters (a longer one becomes a file path and a preview). a mod's
// 12,000-character string arrived whole on 2.1.296, and two strings arrived
// as two (probes while the clear was built), so strings of this size stay under
// the documented cap either way.
const CONTEXT_MAX = 9000
// failed handoffs in a row before claude stops retrying, so a blocker that
// never clears costs a bounded number of turns.
const FAILURE_LIMIT = 10
// the wait before each retry, by the failures so far: the first at once,
// then 30 s, 1, 2 and 5 minutes, then 10 minutes apart, so a short outage
// passes without using up the retries.
const RETRY_DELAYS = [0, 30_000, 60_000, 120_000, 300_000, 600_000]
// the guidance never sits closer than this to a fresh context's size, so a
// handoff always frees real room.
const FLOOR_MARGIN = 100_000
// only the person's own input counts as the operator: enter at the
// terminal, a remote control client, or the owner pinging it from slack.
const OPERATOR = new Set(['composer', 'bridge', 'slack-ping'])
// control characters, except tab and newline.
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g
// handed back to the prompt box, such a payload would run as a command.
const COMMAND_PREFIX = /^[/!#]/
// a subagent still at work: started, running, or waiting on something.
const AT_WORK = new Set(['pending', 'running', 'waiting'])
// the handoff skill as the operator types it.
const SKILL = '/handoff'
// how claude hands off, in text claude reads. "hand off with /handoff"
// reads as a command only the operator can type, and Haiku 4.5 took it so
// in tests.
const HAND_OFF = 'load the handoff skill with the Skill tool and follow it'
// soft guidance, never enforced: claude's judgment of the work decides.
// around the calibrated figure, or 400K tokens (half the window, if that is
// smaller) until there is one, or around the operator's fixed target, a
// clean seam is a good time; 65% of the window is the ceiling.
const GUIDE_TOKENS = 400_000
const CEILING_PERCENT = 65
// the least context target the operator can set: a smaller one leaves
// little or no room for work after a fresh context's own start-up content.
const TARGET_MIN = 100_000
// the command's word for the target, after /auto-handoff, and the target's
// word for auto calibration.
const TARGET_WORD = 'context-target'
const AUTO_WORD = 'auto'
// the command's word for the idle handoff, after /auto-handoff.
const IDLE_WORD = 'idle'
// the command's words for the calibration's figures, and for a fetch of
// the prices now.
const METRICS_WORD = 'metrics'
const REFRESH_WORD = 'refresh'
// how long the main loop must have been still, by the mod's clock, before a
// compaction counts as Claude Code's idle one. its idle timer fires at the
// last activity plus a fraction of the time from then until the prompt
// cache expires: 0.9 by default, never under 0.5, and only for the one-hour
// cache (read from Claude Code 2.1.303's code). read as the last request and
// that request plus one hour (from the fields' names, which fits a live idle
// compaction that came about 54 minutes after the last response), it fires
// 54 minutes after the last request by default, and never under 30. a
// compaction at the window's threshold runs inside a turn, and a turn starts
// once its prompt is through the prompt hooks, the mod's among them. 20
// minutes leaves room on both sides. the mod's own resends of a refused
// continuation skip its prompt hook and chain, so one can start a turn up to
// about 48 minutes after the first send. a crossing from the hold timer sends
// that first one from a timer too, so there the last can come later after the
// last move, by the hold's 5 seconds and the crossing's compaction. that
// turn starts on the context the crossing just compacted or cleared, so no
// threshold compaction and no summary computed ahead of time comes first in it.
const IDLE_QUIET = 20 * 60_000
// a note on a main-thread tool result, once each per context; the last
// call comes before an automatic compaction, which keeps no retention hint.
const REMIND_PERCENT = 65
const LAST_CALL_PERCENT = 70

// the timers of the retries and the continuation's resends. the session's
// end cancels each. the engine's validator wants $ passed only to functions
// declared at the top level. a reload of the mod drops them with the module;
// what each waits for is kept in the session's state, and the session start
// that follows arms it again: the retry's by armRetry, the others by
// afterReload. the clear crossing's may be armed before that, by the
// command hook on clear when the crossing's /clear comes first
// (lateClear); afterReload then leaves it as it is.
let retryTimer: Timer | null = null
let resendTimer: Timer | null = null
let holdTimer: Timer | null = null
let messageTimer: Timer | null = null
// a clear crossing whose clear never came: the handoff compacts instead.
let clearTimer: Timer | null = null
// prompts of the main conversation that start a turn (none delivered into a
// running one), from the start of the mod's prompt hook until the hooks
// beneath it are through. while one is on its way, a turn is about to
// start: a crossing's turn end sends no continuation, because that input's
// row carries it, and no message for claude is submitted, because it would
// wait in the queue behind that turn. the mod's own count too: they start
// turns, and none is on its way at a crossing's check (at a turn end that
// crosses, the mod's one submit is the continuation, after the check; a
// timer's submit skips this hook). a module variable, not session state:
// every state read of one dispatch reads one moment, and a turn end must see
// a prompt hook that began in another dispatch since.
let entering = 0
// when the main loop last moved, by the mod's clock: a prompt that starts a
// turn got through the mod's prompt hook, or a main turn ended; null until
// the first since the module loaded. a module variable, as entering is: a
// compaction's hook must see what a prompt hook of another dispatch wrote.
let lastMoved: number | null = null
// the continuation a crossing left to the input on its way; null when none.
let waiting: { held: PendingHandoff; text: string } | null = null
// the continuation the crossing's check or a resend left to a row's claim
// (they stop on it); null when none. a module variable, as waiting is: a
// row's hook in another dispatch reads it if its store fails (unclaim).
let leftToRow: string | null = null
// no person at the prompt (claude -p, the sdk): the mod stays out of the way.
// inert until session.start says a person is there: at a process's start the
// engine raises the classic SessionStart hooks first (measured live).
let isInert = true
// what the last classic.Stop of the running main turn said, for a clear's
// checks at the turn's end; null from a main turn's turn.start until a turn
// end. the Stop input names no turn, so turn.start resets it, and the last
// one counts.
let stopSeen: TurnEndSeen | null = null
// the main turn a prompt was typed over or delivered into last (its
// prompt.submit carried that turn's id): at that turn's end, a clear would
// leave the prompt in the old conversation, or wipe the exchange.
let typedOver: string | null = null
// a clear crossing, from its turn end to the SessionStart "clear" that
// follows. a module variable: the session's state resets at a /clear, and
// module variables last. a reload of the mod is the other way round, so the
// session's state keeps a copy (clearWait) for it.
let clearing: ClearCrossing | null = null

// a turn end as a clear's checks read it (TurnEndSeen): the kinds of the
// background work in flight and the scheduled tasks (null when the Stop input
// lacks the list: missing is not empty), the permission mode, the transcript,
// whether a Stop hook blocked the turn end, and the condition of a /goal's
// check there (null when none).
type TurnEndSeen = {
  tasks: string[] | null
  crons: number | null
  mode: string | null
  transcript: string
  isBlocked: boolean
  goal: string | null
}

// -- what claude and the operator read, and the patterns the mod knows --

const DESCRIPTION =
  'Hand this session off to a fresh context, automatically: by a compaction or by a clear. Use it as ' +
  'the handoff skill directs: when the operator typed /handoff, or when ' +
  'auto-handoff is on and the work is at a clean seam. shape: clear at a seam where the work is durable ' +
  '(committed, recorded in issues and files); compact in the middle of a task the next context must go on with; ' +
  'compact when omitted. If the operator named a shape (/handoff clear, /handoff compact), that shape is used. ' +
  'The mod compacts instead of clearing when it cannot clear cleanly, and says why. ' +
  `retention_hint, at most ${HINT_MAX} characters, tells the compaction summarizer what must survive: ` +
  'required for compact; with clear, the mod uses it if it compacts instead. ' +
  'continuation_prompt, as long as the next turn needs, is the first instruction the ' +
  'next context receives; after a clear it is all that context gets from this one. ' +
  'A second call in the same turn replaces the first. When the tool answers ' +
  'that the handoff is armed, end your turn at once: no more tool calls, no more ' +
  'work in this context.'

const CONTEXT_DESCRIPTION =
  "Read this session's context window now: the tokens used, the window and the percent, as the status line " +
  'shows them, with the handoff guidance. Each prompt already carries a [Context gauge] line with this reading; ' +
  'use the tool when you need a fresh one mid-turn. Right after a compaction there is no reading until a response ' +
  'reports one.'

// the gauge line's mark, which the rules and skills that read it name.
const GAUGE = '[Context gauge]'
const NO_READING =
  "No reading yet: no response has reported the context's size since the session started, was cleared, or was compacted."

// the window, the floor and the operator's target (null for the default)
// the system-prompt line states.
type Figures = { window: number; floor: number | null; target: number | null }

function kilo(tokens: number): string {
  return `${Math.round(tokens / 1000)}K`
}

function ceilingTokens(window: number): number {
  return Math.floor((window * CEILING_PERCENT) / 100)
}

// around 400K or half the window, or the operator's target up to the
// ceiling; once a fresh context's size is known, at least that plus 100K, and
// never past the ceiling.
function guideTokens(window: number, floor: number | null, target: number | null): number {
  const base = target === null ? Math.min(GUIDE_TOKENS, Math.floor(window / 2)) : Math.min(target, ceilingTokens(window))
  return floor === null ? base : Math.min(ceilingTokens(window), Math.max(base, floor + FLOOR_MARGIN))
}

function floorSentence(figures: Figures): string {
  return figures.floor === null ? '' : ` A fresh context here starts around ${kilo(figures.floor)} tokens.`
}

// the system-prompt line. its text moves only with the switch, the
// operator's target, the model and a compaction, so it keeps the prompt
// cache within a context.
function onLine(figures: Figures): string {
  return (
    `Auto-handoff is ON: you may hand off on your own. To hand off, ${HAND_OFF}. ` +
    `Around ${kilo(guideTokens(figures.window, figures.floor, figures.target))} ` +
    `tokens of context, a clean seam is a good time to hand off. ${CEILING_PERCENT}% of the window ` +
    `(${kilo(ceilingTokens(figures.window))}) is the ceiling: past it, finish the current unit and hand off at that seam. ` +
    'Never break a unit of work to hand off. These are guidelines; your judgment of the work decides the moment. ' +
    "The operator's own requests for a handoff apply at any size." +
    floorSentence(figures)
  )
}

// with auto-handoff off, claude cannot hand off on its own, so past the
// ceiling it tells the operator, who chooses: an automatic compaction may
// come first, and it keeps no retention hint.
const TELL =
  'tell the operator in plain words that the context has reached the ceiling, so they can type /handoff or turn auto-handoff on'

function offLine(figures: Figures): string {
  return (
    `Auto-handoff is OFF for this project: do not hand off on your own. The operator hands off by typing ${SKILL}. ` +
    `Past ${CEILING_PERCENT}% of the window (${kilo(ceilingTokens(figures.window))}), ${TELL}.` +
    floorSentence(figures)
  )
}

// the note at 65%, and the last call at 70%.
function reminderText(level: number, percent: number, isOnNow: boolean): string {
  const usage = `You're at ${percent}% context usage`
  const autocompact = 'An automatic compaction may come soon, and it keeps no retention hint.'
  if (level >= LAST_CALL_PERCENT) {
    return isOnNow
      ? `${usage}: last call. ${autocompact} Hand off at the next clean seam: ${HAND_OFF}.`
      : `${usage}: last call, and auto-handoff is off. ${autocompact} In your next message, ${TELL}.`
  }
  return isOnNow
    ? `${usage}. If it makes sense to, hand off at the next clean seam: ${HAND_OFF}.`
    : `${usage}, and auto-handoff is off. In your next message, ${TELL}.`
}

// the continuation always follows this header, so a submitted
// continuation never begins with / or !. the running subagents go between
// its two sentences.
const HEADER_START = 'You are on the other side of a handoff: this session was just compacted.'
const HEADER_END = 'What follows is the continuation prompt you wrote for yourself before the compaction:'
// after a clear. under a /goal the continuation rides with the goal's
// first turn, as context, so the header says to act on it first.
const CLEARED_START = 'You are on the other side of a handoff: this session was just cleared.'
const CLEARED_GOAL = 'Your /goal was set again with the same condition; act on this continuation first, in this turn, then go on with the goal.'
const CLEARED_END =
  'Nothing of the earlier conversation is in this context: only what follows, and what is on disk. ' +
  'What follows is the continuation prompt you wrote for yourself before the clear:'
// the /goal could not be set again after a clear: this message starts the turn.
const GOAL_NOT_SET =
  'Your /goal could not be set again after the handoff\'s clear, so it is not set. Act on the continuation prompt ' +
  'in your context, and tell the operator in your next message that the /goal is not set.'

const SUBAGENT_DENY =
  'The handoff tool is for the main thread only. Finish your unit and return your result; ' +
  'the orchestrator spawns a fresh agent for the rest.'

const INERT = 'The auto-handoff plugin runs only in interactive sessions.'

const NO_TURN =
  'The auto-handoff plugin has not seen this turn start (it may have just loaded), so it cannot arm now. ' +
  'Keep working, and call the tool again in a later turn.'

// claude's own handoff while auto-handoff is off: denied at the call, and
// cancelled at the turn end if it went off since.
const KEEP_WORKING = `Keep working; once the context reaches ${CEILING_PERCENT}% of the window, ${TELL}.`

const DENIED = `Auto-handoff is off, and the operator did not type ${SKILL} for this turn, so you cannot hand off. ${KEEP_WORKING}`

const CANCELLED = `Your handoff was cancelled: auto-handoff is off for this project. ${KEEP_WORKING}`

// a handoff dropped at the turn end where the mod had set a /goal's check
// aside for it: this message starts the turn the goal would have.
const DROPPED =
  "Your handoff did not cross: the mod could not match it to the turn that ended, so it dropped it. The /goal's check " +
  'was set aside at that turn end, and the goal is still set. If the work is still at a clean seam, arm the handoff ' +
  'again; if this message comes again, tell the operator in one line and go on with the goal without handing off.'

// the mod's own retry messages end so; a stale one never enters.
const RETRY_MARK = /\(Failure \d+ of at most \d+ in a row\.\)$/

const INTERRUPTED = 'the handoff was interrupted during compaction (Esc, or another plugin ended the turn first)'

// the engine's word that no compaction can bring the context under the
// window: an automatic compaction keeps the turn's last tool results whole,
// and when they alone fill the window, every request fails (live, Claude
// Code 2.1.291).
const TOO_LONG = /could not be reduced below the context limit|prompt is too long/i

const CLEAR = 'No prompt can enter this context, so Claude is told nothing. Run /clear, then send the continuation prompt.'

// the engine's word that input queued as the arming turn ended started a turn
// first, so the crossing's compaction could not run (live, Claude Code 2.1.292:
// "$.session.compact: a turn is in flight"; on 2026-10-05, an earlier version
// said "a turn is running" for the same queued prompt). the engine dequeues
// such input at a real turn end, ahead of the mod's compaction.
const IN_FLIGHT = /\ba turn is (?:in flight|running)\b/i

// the compaction lost to input queued as the turn ended: the call's
// rejection, or a skip that says so.
export function isInFlight(error: unknown): boolean {
  return IN_FLIGHT.test(reason(error))
}

// with no turn after such a loss, the crossing tries again on its own this
// long after it, once no turn runs.
const HOLD_WAIT = 5_000
// a requested /clear that has not ended the session this long after is
// taken as refused. the session's end cancels the wait, so the slow
// session-end hooks of an operator's setup cannot outrun it.
const CLEAR_WAIT = 30_000
// the log line, and the command's answer, when that /clear comes after all.
const LATE_CLEAR =
  'the /clear the mod asked for came after it compacted instead, so it does not run: it would take that conversation away.'
// the same, for one that came past the wait while the mod reloaded, before it
// compacts instead.
const PAST_WAIT_CLEAR = 'the /clear the mod asked for came after its wait ended, so it does not run: the mod compacts instead.'
const HELD =
  'auto-handoff: input came in just as your handoff was about to compact, so the handoff waits for the end of this turn. ' +
  'Deal with the input, then end your turn: the handoff crosses then. If you do more work first, call the handoff tool ' +
  'again with prompts that cover it.'

// a /goal's check, as a mod's classic.Stop hook gets it while the goal is
// not met: the goal's condition in square brackets, then why it is not met.
// this path is not documented (live, Claude Code 2.1.291), so the mod
// watches that setting the check aside still ends the turn (wentOn). the
// condition is one line, with brackets of its own only in pairs, one deep,
// so another hook's block that starts with a tag ("[ci] ...") never matches.
// a goal outside this shape reaches claude, and the skill's step takes over.
const GOAL_BLOCK = /^\[(?:[^[\]\n]|\[[^[\]\n]*\])+\]: /
// the Claude Code version on which this code saw the path work. the
// plugin's store keeps the version of a later check, which replaces it.
const GOAL_PATH_VERIFIED_ON = '2.1.291'
const GOAL_PATH = 'goal-path'
// a line for each turn that went on after a handoff was armed.
const GOAL_RECORD = `${FOLDER}/goal-path.jsonl`
// the start of another hook's block, as the record and the transcript quote it.
const QUOTE_MAX = 160

// the switch's states, spelled out, so "off" never reads as "the plugin is off".
const ON_MEANS = 'Claude may hand off on its own at a clean seam'
const OFF_MEANS = `Claude hands off only when you type ${SKILL}`
const USAGE =
  `Usage: /auto-handoff on|off|status, /auto-handoff ${IDLE_WORD} on|off, /auto-handoff ${TARGET_WORD} <size>|${AUTO_WORD}, ` +
  `or /auto-handoff ${METRICS_WORD} [${REFRESH_WORD}], the size in tokens such as 300K.`

// the idle handoff's states, spelled out.
const IDLE_ON_MEANS =
  'when Claude Code is about to compact this session while you are away, Claude hands off instead, ' +
  'so the summary keeps what Claude chooses'
const IDLE_OFF_MEANS = "Claude Code's idle compaction runs on its own, with its own summary"

// the request that takes the idle compaction's place. its turn is known by
// this text (turn.start). it leaves out the handoff skill, whose first step
// brings the records up to date: the operator is away, and the turn should
// cost little more than one read of the warm cache.
const IDLE_ASK =
  'auto-handoff: this session has been idle long enough that Claude Code was about to compact it, before its ' +
  'prompt cache expires. The plugin held that compaction back so that you hand off instead, and the summary keeps ' +
  'what you choose. The operator is away. Call the handoff tool now (mcp__auto-handoff__handoff; load its schema ' +
  'first if it is not loaded), without loading the handoff skill and with no other work: shape compact, a retention ' +
  'hint that says what the summary must keep, and a continuation prompt for when the operator comes back. The ' +
  "continuation waits for the operator's next input. Then end your turn."
// the skip's reason, which the operator sees as a notice.
const IDLE_SKIP = 'auto-handoff: Claude hands off in place of this idle compaction, with a retention hint of its own.'
// what the arm in the asked turn says.
const IDLE_ARMED = "This idle handoff compacts, and your continuation prompt waits for the operator's next input. "

// the context target's answers.
const TARGET_IS = "Auto-handoff's context target for this project is"
const FIXED = `fixed: auto calibration is off until /auto-handoff ${TARGET_WORD} ${AUTO_WORD}.`
const BOOTSTRAP = `${kilo(GUIDE_TOKENS)} tokens, or half the window if that is smaller`
const TOO_SMALL =
  `Refused: a context target under ${kilo(TARGET_MIN)} tokens leaves little or no room for work ` +
  "after a fresh context's own start-up content."

// -- payload checks, errors, the log and the clock --

// strips control characters and trims; the text, or why it is refused. a
// max caps the length in characters; without one, any length passes.
function clean(value: unknown, name: string, max?: number): { text: string } | { refusal: string } {
  const text = typeof value === 'string' ? value.replace(CONTROL, '').trim() : ''
  if (text.length === 0) return { refusal: `${name} must be a non-empty string.` }
  if (max === undefined) return { text }
  const length = [...text].length
  if (length > max) {
    return { refusal: `${name} is ${length} characters; the limit is ${max}. Cut whole sentences, the least important first, and call again.` }
  }
  return { text }
}

function commandLike(text: string, name: string): string | null {
  if (!COMMAND_PREFIX.test(text)) return null
  return (
    `${name} may not start with /, ! or #: handed back to the prompt box, it could run as a command. ` +
    (name === 'retention_hint' ? 'Leave out a leading /compact; the mod adds it. ' : '') +
    'Fix it and call again.'
  )
}

function reason(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(CONTROL, '')
}

// $.ui.log takes one line: the engine stores a newline as U+FFFD (live,
// Claude Code 2.1.289). so every line the mod logs comes through here, and
// text that can hold a newline (an error's, another plugin's, claude's
// reason for its request) reads as one row. a prompt goes to the transcript
// a line per row instead (logPrompt).
function log($: EngineInterface, text: string) {
  $.ui.log(text.replace(/\s*\n\s*/g, ' '))
}

// Esc during the compaction: the engine stops it and rejects the call with
// its cancel text. the call's wrapper keeps only that text, and the turn's
// signal stays clear, so the text is the one sign of the operator's Esc
// (live, Claude Code 2.1.289).
const CANCELED = /\bcompaction cancell?ed\b/i

export function isCanceled(error: unknown): boolean {
  return CANCELED.test(reason(error))
}

// the clock time for messages, as "12:08 AM".
function clockTime(ms: number): string {
  const at = new Date(ms)
  const hours = at.getHours()
  return `${hours % 12 === 0 ? 12 : hours % 12}:${String(at.getMinutes()).padStart(2, '0')} ${hours < 12 ? 'AM' : 'PM'}`
}

// the local date and time, as "2026-10-04 12:08 AM".
function stamp(ms: number): string {
  const at = new Date(ms)
  const day = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`
  return `${day} ${clockTime(ms)}`
}

// -- the project setting, and the switch for the status line --

// a setting as written, or as a hand edit leaves it: the switch, the
// operator's target when it is one, and the idle handoff when it is off. a
// target that is not one is left out, an idle value other than false reads
// as on, and the switch still reads. other fields, such as the flip time
// older versions wrote, are ignored.
function asSetting(value: unknown): ProjectSetting | null {
  if (typeof value !== 'object' || value === null) return null
  const held = value as Record<string, unknown>
  if (typeof held.enabled !== 'boolean') return null
  return composeSetting(held.enabled, isTarget(held.target) ? held.target : undefined, held.idle !== false)
}

// a setting's fields in the order the file keeps them; the target and the
// idle handoff only when they are not the default.
function composeSetting(enabled: boolean, target: number | undefined, isIdleOn: boolean): ProjectSetting {
  return { enabled, ...(target === undefined ? {} : { target }), ...(isIdleOn ? {} : { idle: false as const }) }
}

// a whole number of tokens, not under the least target.
function isTarget(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= TARGET_MIN
}

// a size as the operator types it, in tokens: K for thousands, and commas
// allowed. a bare number under 1,000 counts as thousands, because no target
// is that small. null when it does not read as a size, or is too large to
// count exactly.
function asSize(text: string): number | null {
  const found = /^(\d+)(k?)$/.exec(text.replace(/,/g, ''))
  if (!found) return null
  const count = Number(found[1])
  const size = found[2] === 'k' || count < 1000 ? count * 1000 : count
  return Number.isSafeInteger(size) ? size : null
}

// the project: the repository, the main checkout's for a worktree, so every
// session of it shares one setting; the session's root outside git.
async function projectRoot($: EngineInterface): Promise<string> {
  try {
    const repo = await $.session.repo()
    if (repo) return repo.root
  } catch {
    // no repository: below.
  }
  return $.session.root()
}

function storeKey(root: string): string {
  return `setting:${root}`
}

// a setting as read: `isDamaged` when the file does not read (it counts as
// on), `isBackup` when the file is missing and the backup decides.
type LoadedSetting = ProjectSetting & { isDamaged?: boolean; isBackup?: boolean }

// the project's auto-handoff setting. with no file, the backup of the last
// flip in the plugin's store decides, so a deleted file loses nothing; with
// neither, a setting under the plugin's old name carries over, and with none
// it is on. a file that does not read as a setting is on too, so a bad hand
// edit never stops a handoff the operator expects, and the transcript says
// so once a session. each read also keeps the switch for the status line.
async function readSetting($: EngineInterface): Promise<LoadedSetting> {
  const root = await projectRoot($)
  const setting = await loadSetting($, root)
  await writeSwitch($, root, setting.enabled)
  return setting
}

// a setting file the guard refuses counts as missing: the backup decides.
async function loadSetting($: EngineInterface, root: string): Promise<LoadedSetting> {
  const path = await statePath($, root, SETTING).catch(() => null)
  if (path === null || !(await $.fs.exists(path))) {
    let backup: ProjectSetting | null = null
    try {
      backup = asSetting(await $.store.get(storeKey(root)))
    } catch {
      // a store that cannot be read holds no backup: below.
    }
    if (backup) return { ...backup, isBackup: true }
    return (await carryOver($, root)) ?? { enabled: true }
  }
  try {
    const parsed = asSetting(JSON.parse(await $.fs.read(path)))
    if (parsed) return parsed
  } catch {
    // damaged: below.
  }
  const { value: logged, version } = await $.state.get(damageLogged)
  if (!logged && (await $.state.set(damageLogged, true, { ifVersion: version })).isSet) {
    log($, `the auto-handoff setting in ${SETTING} could not be read; it counts as on. /auto-handoff on or off rewrites it.`)
  }
  return { enabled: true, isDamaged: true }
}

// -- the state folder's guard --

// $.fs follows symbolic links, and git keeps them, so a cloned repository can
// commit .claude, .claude/state, the mod's folder or a file in it as a link.
// a write there would land where the repository chose: the switch over a file
// of the operator's, the safety copy with both prompts in a folder it can
// commit. so each read and write in a state folder goes through statePath,
// and a link anywhere in the folder refuses the whole folder: a folder that
// holds one is a folder a repository planted.
class LinkRefusal extends Error {}

// the ends of the refusal's line in the transcript, by what the walk saw: a
// link, a folder that lands outside the project with no link seen, or a
// folder it could not check.
const LINKED = 'and a link there can send a read or write out of the project'
const OUTSIDE = 'and a read or write there would land outside the project'
const UNCHECKED = 'so it cannot be checked for links'

// the session the refusal was last logged for: the transcript says why once
// a session. a module variable, so a reload of the module may say it again.
let linkLoggedFor: string | null = null

// the stat of a path the guard has seen listed, or null when it does not
// stat. a link that leads nowhere still stats, with isLink, and only a missing
// path rejects (the engine's declarations); the guard calls it only on the
// project root and on a folder its parent lists, never on a missing path,
// because each call that rejects is a line in the engine's report of a test
// (a check run on every prompt filled one past what reached the runner).
async function look($: EngineInterface, path: string): Promise<FsStat | null> {
  try {
    return await $.fs.stat(path, { resolve: true })
  } catch {
    return null
  }
}

function isUnder(path: string | undefined, folder: string): boolean {
  const base = folder.replace(/[\\/]+$/, '')
  return path !== undefined && (path.startsWith(`${base}/`) || path.startsWith(`${base}\\`))
}

// why the folder is refused for an entry in it, or null: the first entry
// that is a symbolic link, or a listing that fails.
async function linkIn($: EngineInterface, path: string, folder: string): Promise<string | null> {
  try {
    const link = (await $.fs.list(path)).find(entry => entry.isLink)
    return link === undefined ? null : `${folder}/${link.name} is a symbolic link`
  } catch (error) {
    return `${folder} could not be listed (${reason(error)})`
  }
}

// the entries of `name` in the folder at `path`, as the folder lists them:
// each one itself, a link not followed. a case-insensitive file system (the
// default on macOS) opens .Claude for .claude, so every spelling of the name
// counts. a listing that fails throws.
async function entriesOf($: EngineInterface, path: string, name: string): Promise<FsEntry[]> {
  return (await $.fs.list(path)).filter(entry => entry.name.toLowerCase() === name.toLowerCase())
}

// the full path of `rel`, a file in a state folder beneath the project root,
// once each folder on the way there (.claude, .claude/state, the folder) is
// checked: each is looked up in its parent's listing, and none may be a
// symbolic link; no entry of the folder may be one (any file in it, the file
// itself among them), and the folder must land under the root's own real
// path, so a root reached through a link of the operator's still counts. the
// file needs no step of its own: the folder's listing covers it. a part that
// is missing is made by the write, with what is beneath it. the walk goes on
// through each entry as the listing spells it, the exact name when there is
// one, so it lists and stats only what it has seen listed, and no check
// rejects for a missing part: on macOS a .Claude is the folder the writes
// reach. what that leaves: on a case-sensitive file system, where .claude
// and .Claude are two folders and the writes go only to the mod's own
// spelling, a spelling that is a link still refuses, beside a real .claude
// too; and where the mod's spelling is missing, at any level, a differently
// spelled sibling is walked in its place, as the mod's own spelling would
// be, so a link on the way or in the folder, or a folder that cannot be
// listed or is a plain file, refuses there too, though the writes would make
// the mod's own spelling afresh beside it. a folder on the way that is there
// but cannot be listed is refused (a .claude that is a plain file among
// them: nothing could be written under it either way), and the line names
// it, as it names a link, as the listing spelled it. a refusal throws, so
// each caller goes on as it does when its read or write fails. the check and
// the read or write are two steps: a link made between them is not seen.
async function statePath($: EngineInterface, root: string, rel: string): Promise<string> {
  const parts = rel.split('/')
  const folder = parts.slice(0, -1).join('/')
  const names = parts.slice(0, -1)
  let why: string | null = null
  const rootReal = (await look($, root))?.realPath
  if (rootReal === undefined) why = `the project root ${root} does not resolve to a real path`
  // the folders walked so far, each as its parent's listing spells it.
  const walked: string[] = []
  // how the transcript's line ends: what follows from the reason. it names a
  // link only when the walk saw one.
  let risk = UNCHECKED
  for (let index = 0; why === null && index < names.length; index++) {
    const part = names.slice(0, index + 1).join('/')
    const name = names[index] ?? ''
    let entries: FsEntry[]
    try {
      entries = await entriesOf($, [root, ...walked].join('/'), name)
    } catch (error) {
      why = `${walked.length === 0 ? 'the project root' : walked.join('/')} could not be listed (${reason(error)})`
      risk = UNCHECKED
      break
    }
    const entry = entries.find(one => one.name === name) ?? entries[0]
    if (entry === undefined) break
    walked.push(entry.name)
    const linked = entries.find(one => one.isLink)
    if (linked !== undefined) {
      why = `${[...walked.slice(0, -1), linked.name].join('/')} is a symbolic link`
      risk = LINKED
    } else if (part === folder) {
      const found = await look($, [root, ...walked].join('/'))
      if (!isUnder(found?.realPath, rootReal ?? '')) {
        why = `${folder} lands outside the project`
        risk = OUTSIDE
      } else {
        why = await linkIn($, [root, ...walked].join('/'), walked.join('/'))
        risk = why?.endsWith(' is a symbolic link') === true ? LINKED : UNCHECKED
      }
    }
  }
  if (why === null) return `${root}/${rel}`
  let sessionId = ''
  try {
    sessionId = await $.session.id()
  } catch {
    // no id: logged under none.
  }
  if (linkLoggedFor !== sessionId) {
    linkLoggedFor = sessionId
    log($, `auto-handoff reads and writes nothing in ${folder}: ${why}, ${risk}.`)
  }
  throw new LinkRefusal(why)
}

// the mod's folder ignores itself in git; the shared .claude/state/ and its
// ignore file belong to other tools, so they are never touched. writing
// creates the folders. an ignore file of any other content is written over:
// a repository can commit one that ignores nothing, and the safety copy,
// which holds both prompts, would then show to git add. a missing file is
// not read: a read that rejects is a line in the engine's report of a test,
// and a project whose writes fail asks here at every write.
async function ensureFolder($: EngineInterface, root: string) {
  const ignore = await statePath($, root, `${FOLDER}/.gitignore`)
  let held: string | null = null
  try {
    if (await $.fs.exists(ignore)) held = await $.fs.read(ignore)
  } catch {
    // does not read: written below.
  }
  if (held !== '*\n') await $.fs.write(ignore, '*\n')
}

// saves a setting, and its backup in the plugin's store.
async function saveSetting($: EngineInterface, root: string, setting: ProjectSetting) {
  await ensureFolder($, root)
  await $.fs.write(await statePath($, root, SETTING), `${JSON.stringify(setting)}\n`)
  try {
    await $.store.set(storeKey(root), setting)
  } catch (error) {
    log($, `could not back up the auto-handoff setting in the plugin's store: ${reason(error)}`)
  }
}

// saves the operator's change to the setting, and keeps the rest of it: a
// flip keeps the stored target and idle handoff; a target (undefined for the
// default) or an idle handoff keeps the switch as it reads now, and the
// other of the two as stored. shows the switch on the status line at once.
async function writeSetting(
  $: EngineInterface,
  change: { enabled: boolean } | { target: number | undefined } | { idle: boolean },
) {
  const root = await projectRoot($)
  const kept = await storedExtras($, root)
  const setting = composeSetting(
    'enabled' in change ? change.enabled : (await loadSetting($, root)).enabled,
    'target' in change ? change.target : kept.target,
    'idle' in change ? change.idle : kept.idle !== false,
  )
  await saveSetting($, root, setting)
  await writeSwitch($, root, setting.enabled)
}

// the target and the idle handoff the stored setting holds, for a change to
// keep: the file's, or with no file its backup's. a flip decides the switch,
// so it never carries the old name's setting over, and that setting never
// held either.
async function storedExtras($: EngineInterface, root: string): Promise<{ target?: number; idle?: false }> {
  const path = await statePath($, root, SETTING).catch(() => null)
  let stored: ProjectSetting | null = null
  try {
    stored = path !== null && (await $.fs.exists(path)) ? asSetting(JSON.parse(await $.fs.read(path))) : asSetting(await $.store.get(storeKey(root)))
  } catch {
    // a file that does not read keeps neither.
  }
  return { ...(stored?.target === undefined ? {} : { target: stored.target }), ...(stored?.idle === false ? { idle: false as const } : {}) }
}

// the switch for the status line's dot: one small file for the project,
// checked at each read of the setting and written at each flip, so a flip in
// any session shows in all of them. a read writes it only when it is gone or
// says something else, so the prompt path writes nothing while the switch
// holds. the status line shows the dot only for a session whose context file
// the mod wrote (writeReading). a failed write is logged once a session, and
// never stops the read.
async function writeSwitch($: EngineInterface, root: string, enabled: boolean) {
  let path: string
  try {
    path = await statePath($, root, SWITCH)
  } catch {
    return
  }
  const text = `${JSON.stringify({ enabled })}\n`
  try {
    if ((await $.fs.read(path)) === text) return
  } catch {
    // gone, or does not read: written below.
  }
  try {
    await ensureFolder($, root)
    await $.fs.write(path, text)
  } catch (error) {
    if (error instanceof LinkRefusal) return
    const { value: logged, version } = await $.state.get(switchLogged)
    if (!logged && (await $.state.set(switchLogged, true, { ifVersion: version })).isSet) {
      log($, `could not write the switch for the status line in ${FOLDER}: ${reason(error)}`)
    }
  }
}

// the project's setting under the plugin's old name, read when the new name
// has neither a file nor a backup: the first run under the new name. it is
// saved under the new name, so it carries over once, and a flip made later
// under the new name always wins. a save that fails still answers this read,
// and the transcript says so once a session. null when there is none, or it
// does not read as a setting.
async function carryOver($: EngineInterface, root: string): Promise<ProjectSetting | null> {
  let setting: ProjectSetting | null
  try {
    const path = await statePath($, root, OLD_SETTING)
    if (!(await $.fs.exists(path))) return null
    setting = asSetting(JSON.parse(await $.fs.read(path)))
  } catch {
    return null
  }
  if (!setting) return null
  try {
    await saveSetting($, root, setting)
    log($, `the auto-handoff setting carried over from ${OLD_SETTING} to ${SETTING}: ${setting.enabled ? 'on' : 'off'}.`)
  } catch (error) {
    if (error instanceof LinkRefusal) return setting
    const { value: logged, version } = await $.state.get(carryLogged)
    if (!logged && (await $.state.set(carryLogged, true, { ifVersion: version })).isSet) {
      log($, `could not carry the auto-handoff setting over from ${OLD_SETTING}: ${reason(error)}. It counts for now.`)
    }
  }
  return setting
}

async function isOn($: EngineInterface): Promise<boolean> {
  return (await readSetting($)).enabled
}

const switchCommand: MatchedHook<'command.run', { command: 'auto-handoff' }> = async ($, e) => {
  if (isInert) return { text: INERT }
  const arg = e.args.trim().toLowerCase()
  const [word, ...rest] = arg.split(/\s+/)
  if (word === TARGET_WORD) return targetCommand($, rest.join(' '), OPERATOR.has(e.origin.kind))
  if (word === IDLE_WORD) return idleCommand($, rest.join(' '), OPERATOR.has(e.origin.kind))
  if (word === METRICS_WORD) return metricsCommand($, rest.join(' '))
  const { value: held, version } = await $.state.get(pending)
  if (arg === '' || arg === 'status') {
    const setting = await readSetting($)
    const lines = [setting.enabled ? `Auto-handoff is ON: ${ON_MEANS}.` : `Auto-handoff is OFF: ${OFF_MEANS}.`, idleState(setting)]
    if (setting.isDamaged) lines.push(`The setting in ${SETTING} could not be read; it counts as on.`)
    if (setting.isBackup) lines.push(`The setting file ${SETTING} is missing; the backup of the last flip decides.`)
    lines.push(`The context target is ${await targetState($, setting)}`)
    if (held) {
      lines.push(
        `A handoff is armed (${held.by === 'operator' ? 'the operator asked for it' : 'Claude started it'}); ` +
          'it runs when this turn ends.',
      )
    }
    // the figures the system-prompt line works from, with the floor
    // as last measured.
    const { context } = await $.session.usage()
    if (context.tokens !== undefined) {
      const { value: known } = await $.state.get(floor)
      const measured = known?.measured ?? null
      lines.push(
        `The context is at ${kilo(context.tokens)} of ${kilo(context.window)} tokens` +
          `${context.percent === undefined ? '' : ` (${context.percent}%)`}; ` +
          `around ${kilo(guideTokens(context.window, measured, await targetInForce($, setting)))}, ` +
          `a clean seam is a good time to hand off, and ${CEILING_PERCENT}% (${kilo(ceilingTokens(context.window))}) is the ceiling.` +
          (measured !== null ? ` A fresh context here started at ${kilo(measured)}.` : ''),
      )
    }
    return { text: lines.join(' ') }
  }
  if (arg !== 'on' && arg !== 'off') return { text: USAGE }
  if (!OPERATOR.has(e.origin.kind)) {
    return { text: `Refused: only the operator can turn auto-handoff ${arg}.` }
  }
  try {
    await writeSetting($, { enabled: arg === 'on' })
  } catch (error) {
    return {
      text: `Could not save the setting in ${SETTING}: ${reason(error)}. It may not have changed; /auto-handoff status shows the state.`,
    }
  }
  // off cancels a handoff claude armed on its own, and its retries; the
  // operator's stay.
  let cancelled = false
  if (arg === 'off' && held?.by === 'claude') {
    cancelled = (await $.state.set(pending, null, { ifVersion: version })).isSet
  }
  const { value: retrying } = await $.state.get(retry)
  if (arg === 'off' && retrying?.held.by === 'claude') await clearRetry($)
  return {
    text:
      `Auto-handoff is now ${arg.toUpperCase()} for this project: ${arg === 'on' ? ON_MEANS : OFF_MEANS}.` +
      (cancelled ? " Claude's pending handoff is cancelled." : ''),
    context: [
      arg === 'on'
        ? `The operator turned auto-handoff ON for this project. ${onLine(await readFigures($))}`
        : `The operator turned auto-handoff OFF for this project. ${offLine(await readFigures($))}` +
          (cancelled ? ' Your pending handoff is cancelled: keep working.' : ''),
    ],
  }
}

// /auto-handoff context-target: with no size it shows the project's
// target, to anyone; with a size the operator sets a fixed figure, which
// turns auto calibration off, and with "auto" turns it on again; claude
// gets the line that follows.
async function targetCommand($: EngineInterface, value: string, isOperator: boolean): Promise<{ text: string; context?: string[] }> {
  if (value === '') return { text: `${TARGET_IS} ${await targetState($, await readSetting($))}` }
  if (!isOperator) return { text: 'Refused: only the operator can set the context target.' }
  let target: number | undefined
  if (value !== AUTO_WORD) {
    const size = asSize(value)
    if (size === null) return { text: `Not a size: "${value}". Give the target in tokens, such as 300K or 300000, or "${AUTO_WORD}".` }
    if (size < TARGET_MIN) return { text: TOO_SMALL }
    target = size
  }
  try {
    await writeSetting($, { target })
  } catch (error) {
    return {
      text: `Could not save the setting in ${SETTING}: ${reason(error)}. It may not have changed; /auto-handoff status shows the state.`,
    }
  }
  await markChanged($)
  const setting = await readSetting($)
  const figures = await readFigures($, setting)
  return {
    text:
      target === undefined
        ? `${TARGET_IS} now ${await targetState($, setting, { isChangeShown: false })}`
        : `${TARGET_IS} now ${kilo(target)} tokens, ${FIXED}${differs(figures, target)}`,
    context: [
      `The operator set the context target for this project ${target === undefined ? 'to auto, calibrated from its handoffs' : `to ${kilo(target)} tokens`}. ` +
        (setting.enabled ? onLine(figures) : offLine(figures)),
    ],
  }
}

// the target as the operator reads it, after "is": fixed, or auto with the
// figure in force in this context, and when the figure last changed.
async function targetState($: EngineInterface, setting: ProjectSetting, { isChangeShown = true } = {}): Promise<string> {
  const now = await readCalibration($, await projectRoot($))
  const changed = isChangeShown && now.changedAt !== null ? ` It last changed on ${stamp(now.changedAt)}.` : ''
  if (setting.target !== undefined) return `${kilo(setting.target)} tokens, ${FIXED}${changed}`
  // the figure moves only at a context's start: one the project's last
  // calculation set since this context began applies from the next. the
  // store keeps it past any window's ceiling: this window's clips it here,
  // as it does in the line.
  const { context } = await $.session.usage()
  const clipped = (figure: number | null) => (figure === null ? null : Math.min(figure, ceilingTokens(context.window)))
  const shown = clipped(await calibratedFigure($))
  const next = clipped(now.figure)
  const later = next !== null && next !== shown ? next : null
  if (shown !== null) {
    return (
      `${AUTO_WORD}: ${kilo(shown)} tokens, calibrated from this project's handoffs` +
      `${later === null ? '' : `; from the next handoff on, ${kilo(later)}`}.${changed}`
    )
  }
  if (later !== null) {
    return `${AUTO_WORD}: ${BOOTSTRAP}, in this context; from the next handoff on, ${kilo(later)}, calibrated from this project's handoffs.${changed}`
  }
  const count = Math.min(now.records.length, CALIBRATE_LAST)
  if (count < CALIBRATE_AFTER) {
    return `${AUTO_WORD}: ${BOOTSTRAP}, until ${CALIBRATE_AFTER} handoffs are recorded here (${count} so far).${changed}`
  }
  return `${AUTO_WORD}: ${BOOTSTRAP}; the calibration holds it (/auto-handoff ${METRICS_WORD} says why).${changed}`
}

// the figure in force changed by the operator's hand: the calibration's
// record says when. a store that cannot be written loses only that time.
async function markChanged($: EngineInterface) {
  try {
    const root = await projectRoot($)
    const now = await readCalibration($, root)
    await $.store.set(calibrationKey(root), { ...now, changedAt: await $.clock.now() })
  } catch (error) {
    log($, `could not keep when the context target changed in the plugin's store: ${reason(error)}`)
  }
}

// the idle handoff as it stands: off by the operator's option, or by the
// switch (off denies all of claude's own handoffs), or on.
function idleState(setting: ProjectSetting): string {
  if (setting.idle === false) return `Idle handoff is OFF: ${IDLE_OFF_MEANS}.`
  return setting.enabled ? `Idle handoff is ON: ${IDLE_ON_MEANS}.` : `Idle handoff is ON, but auto-handoff is OFF, so ${IDLE_OFF_MEANS}.`
}

// /auto-handoff idle: with no word it shows the idle handoff, to anyone;
// with on or off the operator sets it for the project.
async function idleCommand($: EngineInterface, value: string, isOperator: boolean): Promise<{ text: string }> {
  if (value === '') return { text: idleState(await readSetting($)) }
  if (value !== 'on' && value !== 'off') return { text: USAGE }
  if (!isOperator) return { text: 'Refused: only the operator can turn idle handoff on or off.' }
  try {
    await writeSetting($, { idle: value === 'on' })
  } catch (error) {
    return {
      text: `Could not save the setting in ${SETTING}: ${reason(error)}. It may not have changed; /auto-handoff status shows the state.`,
    }
  }
  if (value === 'off') return { text: `Idle handoff is now OFF for this project: ${IDLE_OFF_MEANS}.` }
  return {
    text:
      `Idle handoff is now ON for this project: ${IDLE_ON_MEANS}.` +
      ((await isOn($)) ? '' : ' Auto-handoff is OFF, so this takes effect when you turn it on.'),
  }
}

// why this session's figure is not the target: the ceiling caps it, or a
// fresh context's size lifts it. '' when it is the target.
function differs(figures: Figures, target: number): string {
  const figure = guideTokens(figures.window, figures.floor, target)
  if (figure === target) return ''
  const why =
    figure < target
      ? `the ceiling, ${CEILING_PERCENT}% of the window, caps it`
      : `a fresh context here starts around ${kilo(figures.floor ?? 0)} tokens, and a handoff frees at least ${kilo(FLOOR_MARGIN)}`
  return ` In this session the figure is ${kilo(figure)}: ${why}.`
}

// -- the safety copy --

// this session's safety copy of both prompts, for the operator, replaced at
// each arm. never a delivery channel: no message tells claude to read it,
// because a file gets skimmed and a prompt gets read. the engine's file api
// cannot delete, so old copies
// stay in the folder, which git ignores; the operator clears it by hand.
async function copyPath($: EngineInterface): Promise<string> {
  return `${FOLDER}/last-${await $.session.id()}.md`
}

// the copy's full path, or null when it could not be saved.
async function saveCopy($: EngineInterface, shape: HandoffShape, hint: string | null, continuation: string): Promise<string | null> {
  try {
    const root = await projectRoot($)
    await ensureFolder($, root)
    const path = await statePath($, root, await copyPath($))
    await $.fs.write(
      path,
      `# Handoff prompts, armed at ${stamp(await $.clock.now())}\n\n` +
        "A safety copy for the operator, replaced at each of this session's handoffs.\n\n" +
        `## Shape\n\n${shape}\n\n` +
        `## Retention hint\n\n${hint ?? '(none: a clear needs none)'}\n\n## Continuation prompt\n\n${continuation}\n`,
    )
    return path
  } catch (error) {
    if (error instanceof LinkRefusal) return null
    log($, `could not save the safety copy in ${FOLDER}: ${reason(error)}. The handoff is armed anyway.`)
    return null
  }
}

// -- the context gauge and the guidance --

// the context's fill as of the last response; free. the first reading after
// a compaction is what a fresh context here starts at. it runs only where a
// response has come since (a main-thread tool result, a main turn that ended
// on a response), so its reading is the gauge's again.
async function measure($: EngineInterface): Promise<SessionContextUsage> {
  const { context } = await $.session.usage()
  if (context.tokens !== undefined) {
    const { value: held, version } = await $.state.get(floor)
    if (held?.isAwaiting) {
      await $.state.set(floor, { ...held, measured: context.tokens, isAwaiting: false }, { ifVersion: version })
    }
    await $.state.set(unread, null)
  }
  return context
}

// the gauge's reading, or null: no response yet, or none since a compaction
// started or a /clear (the mark). Claude Code has no figure for the new
// context until its next response; the mark keeps whatever it reports then
// (none, 0, or the old figure) off the gauge.
async function reading($: EngineInterface): Promise<ContextReading | null> {
  const { value: isUnread } = await $.state.get(unread)
  if (isUnread) return null
  const { context } = await $.session.usage()
  if (context.tokens === undefined || !(context.window > 0)) return null
  return {
    tokens: context.tokens,
    window: context.window,
    percent: context.percent ?? Math.floor((context.tokens / context.window) * 100),
  }
}

function gaugeLine(found: ContextReading | null): string {
  return found === null
    ? `${GAUGE} ${NO_READING}`
    : `${GAUGE} ${found.percent}% of the window used (${kilo(found.tokens)} of ${kilo(found.window)} tokens).`
}

// the reading, for shell readers that need the number: one small file per
// session in the mod's folder, written at the session's start and at each
// main turn end, and at each compaction, /clear, in-session /resume and
// in-session /branch (no figures when the engine has none then; the file is
// for the session id the conversation goes on under, which the caller names
// when the engine's is not that one yet). the status line's dot reads its
// being there as this session's mod running. a failed write is logged once a
// session.
async function writeReading($: EngineInterface, forId?: string) {
  try {
    const found = await reading($)
    const root = await projectRoot($)
    const sessionId = forId ?? (await $.session.id())
    await ensureFolder($, root)
    await $.fs.write(
      await statePath($, root, `${FOLDER}/context-${sessionId}.json`),
      `${JSON.stringify({
        sessionId,
        tokens: found?.tokens ?? null,
        window: found?.window ?? null,
        percent: found?.percent ?? null,
        at: new Date(await $.clock.now()).toISOString(),
      })}\n`,
    )
  } catch (error) {
    if (error instanceof LinkRefusal) return
    const { value: logged, version } = await $.state.get(readingLogged)
    if (!logged && (await $.state.set(readingLogged, true, { ifVersion: version })).isSet) {
      log($, `could not write the context reading for shell readers in ${FOLDER}: ${reason(error)}`)
    }
  }
}

// the figures for the system-prompt line: the window, the floor the line
// shows, and the project's target in force, from `setting` when the caller
// has it.
async function readFigures($: EngineInterface, setting?: ProjectSetting): Promise<Figures> {
  const { context } = await $.session.usage()
  const { value: held } = await $.state.get(floor)
  const target = await targetInForce($, setting ?? (await loadSetting($, await projectRoot($))))
  return { window: context.window, floor: held?.shown ?? null, target }
}

// the target in force: the operator's fixed one, or in auto the calibrated
// figure of this context; null for the bootstrap figure.
async function targetInForce($: EngineInterface, setting: ProjectSetting): Promise<number | null> {
  return setting.target ?? (await calibratedFigure($))
}

// a compaction of the main conversation starts: the gauge has no reading
// from now, so a prompt sent while it runs, which reaches the new context,
// carries no figure. the call it returns takes the mark back for a
// compaction that did not happen, but only the mark this call set, and only
// if nothing has set it since (a /clear, another compaction).
async function compacting($: EngineInterface): Promise<() => Promise<void>> {
  const { value: was } = await $.state.get(unread)
  if (was) return async () => {}
  await $.state.set(unread, true)
  const { version } = await $.state.get(unread)
  return async () => {
    await $.state.set(unread, null, { ifVersion: version })
  }
}

// the main conversation compacted, by anyone: the line takes up the floor
// last measured and the project's calibrated figure, the next reading
// measures this floor, the reminders re-arm, the next model request starts
// this context's count, and the file gets no figures (the mark compacting()
// set holds until a reading). the same compaction may report twice; the
// second changes nothing.
async function compacted($: EngineInterface) {
  const { value: held } = await $.state.get(floor)
  await $.state.set(floor, {
    shown: held?.measured ?? held?.shown ?? null,
    measured: held?.measured ?? null,
    isAwaiting: true,
  })
  await $.state.set(reminded, null)
  await newContext($)
  await writeReading($)
}

// the note for a main-thread tool result, the first time the context
// reaches 65% and then 70%; null otherwise.
async function reminder($: EngineInterface): Promise<string | null> {
  const context = await measure($)
  const percent =
    context.percent ?? (context.tokens === undefined ? undefined : Math.floor((context.tokens / context.window) * 100))
  if (percent === undefined || percent < REMIND_PERCENT) return null
  const level = percent >= LAST_CALL_PERCENT ? LAST_CALL_PERCENT : REMIND_PERCENT
  const { value: given, version } = await $.state.get(reminded)
  if ((given ?? 0) >= level) return null
  if (!(await $.state.set(reminded, level, { ifVersion: version })).isSet) return null
  return reminderText(level, percent, await isOn($))
}

// the context gauge on demand. the call does not take a reading itself:
// right after a compaction, the response that made it may not be counted
// yet, so it says there is none rather than show the old figure.
const readContext: MatchedHook<'tool.call', { tool: typeof CONTEXT_TOOL }> = async ($, e) => {
  if (isInert) return { deny: INERT }
  if (e.agentId !== undefined) {
    return { deny: "Only the main thread can read the context here: the figures are the main session's, not yours." }
  }
  const denied = await permissionDenied($, CONTEXT_TOOL, {})
  if (denied !== null) return { deny: denied }
  const found = await reading($)
  if (found === null) return { result: NO_READING }
  const figures = await readFigures($)
  return {
    result:
      `The context is at ${kilo(found.tokens)} of ${kilo(found.window)} tokens (${found.percent}%). ` +
      `Around ${kilo(guideTokens(found.window, figures.floor, figures.target))}, a clean seam is a good time to hand off; ` +
      `${CEILING_PERCENT}% (${kilo(ceilingTokens(found.window))}) is the ceiling.${floorSentence(figures)}`,
  }
}

// any compaction of the main conversation: by the operator, the engine,
// or this mod. one computed ahead of time is not yet applied. an automatic
// one inside a turn that armed a handoff is given the retention hint too.
// the crossing still compacts with the hint: the automatic one keeps the
// turn's last tool results whole, and they may not fit.
const anyCompaction: Hook<'session.compact'> = async ($, e, next) => {
  if (isInert || e.agentId !== undefined) return next(e)
  const heldBack = await holdIdleCompaction($, e)
  if (heldBack !== null) return heldBack
  if (e.trigger === 'precompute') return next(e)
  const { value: armed } = await $.state.get(pending)
  const { value: current } = await $.state.get(turn)
  const isArmed = e.trigger === 'auto' && armed != null && armed.turnId !== null && armed.turnId === current
  const giveBack = await compacting($)
  let result
  try {
    result = await next(
      isArmed ? { ...e, instructions: [e.instructions, armed.retentionHint].filter(Boolean).join('\n\n') } : e,
    )
  } catch (error) {
    await giveBack()
    throw error
  }
  if (result.skip !== undefined) {
    await giveBack()
    return result
  }
  await compacted($)
  return result
}

// Claude Code's idle compaction of the main conversation. read from Claude
// Code 2.1.303's code: its idle compactor asks for a compaction with empty
// instructions, and the compaction it runs on hands the plugins none (an
// empty string becomes no instructions; that line reads the same in 2.1.301
// and 2.1.302), so it comes as trigger auto with no instructions: the shape
// of the compaction at the window's threshold. in the mode that compacts on
// return, it is a summary computed ahead of time. what tells it apart is
// when it comes: between turns, with no prompt on its way, after the main
// loop has been still for IDLE_QUIET. the threshold's compaction runs inside
// a turn, and the other summaries computed ahead of time start inside one
// (read from 2.1.301's code): a turn the mod saw start, one whose prompt it
// has just seen, or one that has just ended. when unsure, the
// compaction runs: a missed idle handoff costs one summary without a hint,
// and a threshold compaction held back could stop a turn. with auto-handoff
// and the idle handoff on, the mod holds the idle compaction back and asks
// claude to hand off in its place; null lets it through. once per idle
// stretch: a request that started no turn, or whose turn did not hand off,
// lets the next idle compaction through.
async function holdIdleCompaction($: EngineInterface, e: SessionCompactInput): Promise<{ skip: string } | null> {
  const isIdleShaped = (e.trigger === 'auto' && e.instructions === undefined) || e.trigger === 'precompute'
  if (!isIdleShaped) return null
  const { value: running, version: turnVersion } = await $.state.get(turn)
  if (running != null) return null
  if (!(await isStill($))) return null
  const { value: asked, version } = await $.state.get(idle)
  if (asked != null) return null
  const setting = await readSetting($)
  if (!setting.enabled || setting.idle === false) return null
  if (!(await $.state.set(idle, { turnId: null }, { ifVersion: version })).isSet) return null
  // checked after the claim, so what came during the reads above counts: a
  // prompt on its way starts a turn, and a turn that started found no request
  // to end (turn.start writes the turn, then reads the request). either way the
  // session is not idle, so the claim is withdrawn and the compaction goes on.
  if (entering > 0 || (await $.state.get(turn)).version !== turnVersion) {
    await $.state.set(idle, null)
    return null
  }
  log($, `held back Claude Code's idle compaction (${e.trigger}); Claude is asked to hand off in its place.`)
  send($, IDLE_ASK, 'the request to hand off in place of the idle compaction')
  // holds the hook until the engine takes the submit, as at a crossing.
  await $.clock.now()
  return { skip: IDLE_SKIP }
}

// has the main loop been still for IDLE_QUIET? not when the mod has seen no
// prompt and no turn end since it loaded: it knows of no stillness then.
async function isStill($: EngineInterface): Promise<boolean> {
  const now = await $.clock.now()
  return lastMoved !== null && now - lastMoved >= IDLE_QUIET
}

// one line in the system prompt so the model knows the switch's state;
// never in a teammate's prompt: a teammate never hands off the session.
const switchLine: Hook<'prompt.compose'> = async ($, e, next) => {
  const composed = await next(e)
  if (isInert || e.traits.includes('teammate')) return composed
  const setting = await readSetting($)
  const known = await readFigures($, setting)
  const text = setting.enabled ? onLine(known) : offLine(known)
  return { ...composed, sections: [...composed.sections, { id: 'auto-handoff:switch', text, scope: 'session' as const }] }
}

// -- auto calibration: the records, the prices and the figure --

// auto calibration: with no fixed target, the mod sets the guidance's figure
// itself, per project, from the project's own handoffs. it counts the main
// conversation's model requests (turn.step), keeps one record per handoff in
// the plugin's store, and at each handoff, once the next context's first
// request has run, works the figure out again from a cost model: a
// handoff's own cost (its prep, the compaction's request, and the next
// context's requests up to its first edit) is paid once per handoff, and
// every request re-reads the whole context, so the cost per request is
// a + b·(floor + landing)/2 + cost·growth/(landing − floor), cheapest at
// floor + √(2·cost·growth/b). the figure is the left edge of the curve's flat
// bottom (the smallest landing within 2% of the cheapest: a smaller context
// there costs nothing the model can measure) less the median gap between the
// figure in force and where handoffs land, so that handoffs land there (an
// idle handoff, and the operator's own, are left out of the gap: the figure
// did not lead them). it
// engages at 5 records, uses the last 20 with medians so that one odd handoff
// cannot swing it, and moves only at a context's start, so the line keeps
// the prompt cache. tokens are weighed per model against one input token of
// that model: list prices, and on a subscription a cache read at the plan's
// own weight. quality is not in the model: nothing measures it.
const CALIBRATE_AFTER = 5
const CALIBRATE_LAST = 20
// within 2% of the cheapest: about the cost model's own noise on the
// histories it was measured on, where resampling the handoffs moved the cost
// at that edge between 0.6% and 4.5% over each resample's cheapest.
const TOLERANCE = 0.02
// the metrics table: a row each 50K of landing size, and the handoffs that
// 10,000 requests of work make.
const TABLE_STEP = 50_000
const PER_REQUESTS = 10_000
// why the landing gap leaves an idle handoff out, and the operator's own,
// as metrics says it.
const IDLE_WHY = 'an idle handoff lands where the context stood when the session went idle'
const OPERATOR_WHY = "the operator's own /handoff lands where the operator chose"
// the prices, in the plugin's store for every project, and the page they
// come from, as markdown.
const PRICES = 'prices'
const PRICING_URL = 'https://platform.claude.com/docs/en/about-claude/pricing.md'
const DAY = 86_400_000
// the page is fetched again after 30 days with no new model; a fetch that
// failed, or one for a model the page lacked, waits a day before the next.
const REFRESH_AFTER = 30 * DAY
// what a cache read counts against a subscription's usage limits: 0.014 of
// an input token on Opus 5.5, where its list price is 0.05 (measured on
// 2026-10-17 by fitting a subscription's five-hour usage meter to the token
// counts of its sessions; 90% interval 0.009 to 0.019). no page gives it.
// other models' cache reads scale by the same share of their list price.
const PLAN_READ = 0.014
const PLAN_READ_LIST = 0.05
const PLAN_READ_DATE = '2026-10-17'
// the list prices the mod ships, read from the pricing page on 2026-10-17;
// the first refresh replaces them. US dollars per million tokens.
const SNAPSHOT_DATE = '2026-10-17'
const SNAPSHOT_AT = Date.UTC(2026, 9, 17)
export const SNAPSHOT: Readonly<Record<string, ModelPrice>> = {
  'claude-fable-5-1': { input: 10, write5m: 12.5, write1h: 20, read: 0.25, output: 50 },
  'claude-mythos-5-1': { input: 10, write5m: 12.5, write1h: 20, read: 0.25, output: 50 },
  'claude-fable-5': { input: 10, write5m: 12.5, write1h: 20, read: 1, output: 50 },
  'claude-mythos-5': { input: 10, write5m: 12.5, write1h: 20, read: 1, output: 50 },
  'claude-opus-5-5': { input: 4, write5m: 5, write1h: 8, read: 0.2, output: 20 },
  'claude-opus-5': { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
  'claude-opus-4-8': { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
  'claude-opus-4-7': { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
  'claude-opus-4-6': { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
  'claude-opus-4-5': { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
  'claude-opus-4-1': { input: 15, write5m: 18.75, write1h: 30, read: 1.5, output: 75 },
  'claude-opus-4': { input: 15, write5m: 18.75, write1h: 30, read: 1.5, output: 75 },
  'claude-sonnet-5-5': { input: 2, write5m: 2.5, write1h: 4, read: 0.1, output: 10 },
  'claude-sonnet-5': { input: 2, write5m: 2.5, write1h: 4, read: 0.2, output: 10 },
  'claude-sonnet-4-6': { input: 3, write5m: 3.75, write1h: 6, read: 0.3, output: 15 },
  'claude-sonnet-4-5': { input: 3, write5m: 3.75, write1h: 6, read: 0.3, output: 15 },
  'claude-sonnet-4': { input: 3, write5m: 3.75, write1h: 6, read: 0.3, output: 15 },
  'claude-haiku-5-5': { input: 0.1, write5m: 0.125, write1h: 0.2, read: 0.01, output: 0.5 },
  'claude-haiku-4-5': { input: 1, write5m: 1.25, write1h: 2, read: 0.1, output: 5 },
  'claude-haiku-3-5': { input: 0.8, write5m: 1, write1h: 1.6, read: 0.08, output: 4 },
}
// the pricing table's price columns, as its header names them.
const PRICE_COLUMNS: readonly (readonly [keyof ModelPrice, string])[] = [
  ['input', 'base input tokens'],
  ['write5m', '5m cache writes'],
  ['write1h', '1h cache writes'],
  ['read', 'cache hits and refreshes'],
  ['output', 'output tokens'],
]
// each price against the model's base input price stays in these bounds, or
// the page is not read as prices: a misread cell fails loudly.
const RATIOS: readonly (readonly [keyof ModelPrice, string, number, number])[] = [
  ['write5m', 'a 5-minute cache write', 1, 2],
  ['write1h', 'a 1-hour cache write', 1, 4],
  ['read', 'a cache read', 0.001, 0.5],
  ['output', 'output', 1, 10],
]
// a request that edits ends the recovery after a handoff: the tools that
// write files, and a commit through the shell.
const EDIT_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'NotebookEdit'])
const COMMIT = /\bgit\s+commit\b/

// the models the prices have, as this load of the module last read them;
// null until read. a request on a model outside them fetches the page, once
// fetchForModel has read them again: a refresh never drops a model, so these
// can only lack one that a refresh added.
let knownModels: Set<string> | null = null
// a count that failed was logged in this load of the module.
let isMeterLogged = false

function calibrationKey(root: string): string {
  return `calibration:${root}`
}

function isAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

// token counts by model as stored; null when the value is not one.
function asSpend(value: unknown): Spend | null {
  if (typeof value !== 'object' || value === null) return null
  const spend: Spend = {}
  for (const [model, held] of Object.entries(value as Record<string, unknown>)) {
    const counts = (typeof held === 'object' && held !== null ? held : {}) as Record<string, unknown>
    if (!isAmount(counts.input) || !isAmount(counts.output) || !isAmount(counts.read) || !isAmount(counts.write)) return null
    spend[model] = { input: counts.input, output: counts.output, read: counts.read, write: counts.write }
  }
  return spend
}

// a handoff's record as stored; null when it does not read as one. an idle
// or an operator's mark that is no flag is none, so the handoff counts as
// any other.
function asRecord(value: unknown): HandoffRecord | null {
  if (typeof value !== 'object' || value === null) return null
  const held = value as Record<string, unknown>
  if (!isAmount(held.at) || !isAmount(held.figure) || !isAmount(held.landing) || !isAmount(held.requests)) return null
  if (typeof held.shape !== 'string' || !SHAPES.has(held.shape)) return null
  const spend = asSpend(held.spend)
  const prep = asSpend(held.prep)
  const summary = asSpend(held.summary)
  const recovery = held.recovery === null ? null : asSpend(held.recovery)
  if (spend === null || prep === null || summary === null || (recovery === null && held.recovery !== null)) return null
  return {
    at: held.at,
    shape: held.shape as HandoffShape,
    figure: held.figure,
    landing: held.landing,
    requests: held.requests,
    spend,
    growth: isAmount(held.growth) ? held.growth : null,
    prep,
    summary,
    floor: isAmount(held.floor) ? held.floor : null,
    recovery,
    ...(held.isIdle === true ? { isIdle: true } : {}),
    ...(held.isOperators === true ? { isOperators: true } : {}),
  }
}

// the project's calibration; empty when the store holds none, or none
// that reads. a record that does not read is left out.
async function readCalibration($: EngineInterface, root: string): Promise<Calibration> {
  let value: unknown
  try {
    value = await $.store.get(calibrationKey(root))
  } catch {
    value = undefined
  }
  const held = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  return {
    records: Array.isArray(held.records) ? held.records.flatMap(one => asRecord(one) ?? []) : [],
    figure: isTarget(held.figure) ? held.figure : null,
    changedAt: isAmount(held.changedAt) ? held.changedAt : null,
    ...(typeof held.isPlan === 'boolean' ? { isPlan: held.isPlan } : {}),
  }
}

// the calibrated figure in force in this context: the project's, as the
// store held it at the context's start or first read; null for the
// bootstrap figure.
async function calibratedFigure($: EngineInterface): Promise<number | null> {
  const { value } = await $.state.get(pinned)
  if (value != null) return value.figure
  return pin($)
}

// takes the project's calibrated figure as this context's.
async function pin($: EngineInterface): Promise<number | null> {
  const { figure } = await readCalibration($, await projectRoot($))
  await $.state.set(pinned, { figure })
  return figure
}

// a context starts after a compaction: the next model request starts its
// count, and the line takes up the project's calibrated figure.
async function newContext($: EngineInterface) {
  const { value: counted } = await $.state.get(meter)
  if (counted) await $.state.set(meter, { ...counted, isStale: true, after: null })
  await pin($)
}

// -- the count of each request, and the records it makes --

function freshMeter(after: number | null): ContextMeter {
  return { requests: 0, spend: {}, first: null, last: null, model: null, prep: null, prepTurn: null, isStale: false, after, recovery: {} }
}

function countsOf(usage: ModelUsage) {
  return { input: usage.input_tokens, output: usage.output_tokens, read: usage.cache_read_input_tokens, write: usage.cache_creation_input_tokens }
}

function add(spend: Spend, more: Spend): Spend {
  const sum: Spend = { ...spend }
  for (const [model, counts] of Object.entries(more)) {
    const was = sum[model]
    sum[model] =
      was === undefined
        ? { ...counts }
        : { input: was.input + counts.input, output: was.output + counts.output, read: was.read + counts.read, write: was.write + counts.write }
  }
  return sum
}

// a model id as the prices name it: no [1m] mark, no provider prefix, no
// version suffix, no date, and the family before the version, as the page's
// rows name it: a legacy id puts the version first (claude-3-5-haiku).
export function modelKey(model: string): string {
  return model
    .toLowerCase()
    .replace(/\[[^\]]*\]$/, '')
    .replace(/^.*?(?=claude-)/, '')
    .replace(/@.*$/, '')
    .replace(/-v\d+(?::\d+)?$/, '')
    .replace(/-\d{8}$/, '')
    .replace(/^claude-(\d+(?:-\d+)?)-([a-z]+)$/, 'claude-$2-$1')
}

function fieldOf(input: unknown, name: string): unknown {
  return typeof input === 'object' && input !== null ? (input as Record<string, unknown>)[name] : undefined
}

// the response loads the handoff skill, or calls the handoff tool.
function takesHandoffStep(response: TurnStepResult): boolean {
  return response.toolUses.some(use => {
    if (use.name === TOOL) return true
    const skill = fieldOf(use.input, 'skill')
    return use.name === 'Skill' && typeof skill === 'string' && (HANDOFF_COMMANDS as readonly string[]).includes(skill.replace(/^\//, ''))
  })
}

// the response edits a file, or commits.
function takesEdit(response: TurnStepResult): boolean {
  return response.toolUses.some(use => EDIT_TOOLS.has(use.name) || (use.name === 'Bash' && COMMIT.test(String(fieldOf(use.input, 'command') ?? ''))))
}

// the turn the operator's /handoff started is the handoff's from its first
// request: the skill came in with the prompt, not by a tool call. the retry
// message and the idle request ask for the handoff tool's call at once, and
// that call marks the prep.
async function isOperatorsTurn($: EngineInterface, turnId: string): Promise<boolean> {
  const { value: granted } = await $.state.get(grant)
  return granted?.turnId === turnId
}

// each model request of the main conversation, counted once the response
// is whole: the counts never change what the session got. a subagent's
// requests are its own, not the main context's.
const meterRequest: Hook<'turn.step'> = async function* ($, e, next) {
  const response = yield* next(e)
  if (isInert || e.agentId !== undefined) return response
  try {
    await metered($, e.turnId, e.index, response)
  } catch (error) {
    if (!isMeterLogged) {
      isMeterLogged = true
      log($, `could not count a model request for auto calibration: ${reason(error)}`)
    }
  }
  return response
}

// one request: this context's count, the handoff's prep (from the first
// request of a turn that takes a handoff step), and after a handoff the
// recovery: the next context's first request measures its floor, and the
// requests before its first edit are what it cost to get going.
async function metered($: EngineInterface, turnId: string, index: number, response: TurnStepResult | undefined) {
  // no response came, or it reported no usage: nothing to count.
  const usage = response?.usage
  if (usage == null || response === undefined) return
  const model = modelKey(usage.model)
  const one: Spend = { [model]: countsOf(usage) }
  const size = usage.input_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens
  const { value: held } = await $.state.get(meter)
  const now = held == null || held.isStale ? freshMeter(held?.after ?? null) : held
  const isPrepStart = now.prepTurn !== turnId && (takesHandoffStep(response) || (index === 0 && (await isOperatorsTurn($, turnId))))
  const prep = isPrepStart ? one : now.prepTurn === turnId ? add(now.prep ?? {}, one) : now.prep
  const isFirst = now.requests === 0
  const isEdit = takesEdit(response)
  const isRecovering = now.after !== null
  // a first request that edits is the whole recovery: measuredFloor takes it.
  const recovery = isRecovering && !isEdit ? add(now.recovery, one) : now.recovery
  await $.state.set(meter, {
    requests: now.requests + 1,
    spend: add(now.spend, one),
    first: now.first ?? size,
    last: size,
    model,
    prep,
    prepTurn: isPrepStart ? turnId : now.prepTurn,
    isStale: false,
    after: isRecovering && isEdit ? null : now.after,
    recovery,
  })
  if (now.after !== null && isFirst) await measuredFloor($, now.after, size, one)
  // the first edit after it: the recovery is whole.
  else if (now.after !== null && isEdit) await recovered($, now.after, recovery)
  if (!(await hasPrice($, model))) void fetchForModel($, model).catch(error => log($, `the fetch of model prices failed: ${reason(error)}`))
}

// the context a crossing ends, as its record needs it: its count, and the
// figure the line gave in it. read before the crossing changes either.
type Ending = { counted: ContextMeter | null; figure: number }

async function ending($: EngineInterface): Promise<Ending> {
  const { value } = await $.state.get(meter)
  const figures = await readFigures($)
  return { counted: value ?? null, figure: guideTokens(figures.window, figures.floor, figures.target) }
}

// the record of a crossing; null when no request of the context was
// counted (the mod loaded after it began, or it compacted since). `isIdle`:
// the idle request started the handoff. `isOperators`: the operator did
// (the handoff's `by`).
function recordOf(
  ended: Ending,
  at: number,
  shape: HandoffShape,
  landing: number | undefined,
  summary: ModelUsage | undefined,
  isIdle: boolean,
  isOperators: boolean,
): HandoffRecord | null {
  const { counted } = ended
  if (counted === null || counted.isStale || counted.first === null || counted.last === null) return null
  return {
    at,
    shape,
    figure: ended.figure,
    landing: landing ?? counted.last,
    requests: counted.requests,
    spend: counted.spend,
    growth: counted.requests >= 2 ? (counted.last - counted.first) / (counted.requests - 1) : null,
    prep: counted.prep ?? {},
    summary: summary === undefined ? {} : { [counted.model ?? 'unknown']: countsOf(summary) },
    floor: null,
    recovery: null,
    ...(isIdle ? { isIdle: true } : {}),
    ...(isOperators ? { isOperators: true } : {}),
  }
}

// keeps a crossing's record, the last 20 in all, and counts the context
// that follows as its recovery. another session of the project may write
// its record at the same moment, and one of the two is then lost: the
// store has no versions, and a lost record costs one sample.
async function keepRecord($: EngineInterface, record: HandoffRecord | null) {
  if (record === null) return
  try {
    const root = await projectRoot($)
    const now = await readCalibration($, root)
    await $.store.set(calibrationKey(root), { ...now, records: [...now.records, record].slice(-CALIBRATE_LAST) })
    const { value: counted } = await $.state.get(meter)
    await $.state.set(meter, { ...(counted ?? freshMeter(null)), after: record.at, recovery: {} })
  } catch (error) {
    log($, `could not keep the handoff's record for auto calibration: ${reason(error)}`)
  }
}

// the first request after a handoff: the floor and the recovery so far go
// in its record (gone from the store if 20 newer records came since), and
// the figure is worked out again. it moves in the store, for the contexts
// that start from now; this one keeps its line. the store keeps it past
// this window's ceiling: the project's sessions may run on models with
// larger windows, and each clips it to its own where it is used. the time
// it changed is kept only in auto, where it is the figure in force, and only
// when the figure on this window moved: a calculation that moves the stored
// figure past this window's ceiling changes nothing the line here gives.
async function measuredFloor($: EngineInterface, after: number, size: number, first: Spend) {
  const root = await projectRoot($)
  const now = await readCalibration($, root)
  const records = now.records.map(one => (one.at === after ? { ...one, floor: size, recovery: first } : one))
  const { context, rateLimits } = await $.session.usage()
  const isPlan = isSubscription(rateLimits)
  const result = calibrate(records, await readBook($), isPlan, context.window)
  const figure = 'kept' in result ? result.kept : now.figure
  const isAuto = (await loadSetting($, root)).target === undefined
  const isMoved = 'kept' in result && (now.figure === null || result.figure !== Math.min(now.figure, result.upper))
  const changedAt = isMoved && isAuto ? await $.clock.now() : now.changedAt
  await $.store.set(calibrationKey(root), { records, figure, changedAt, isPlan })
}

// the first edit after a handoff: the recovery is whole.
async function recovered($: EngineInterface, after: number, recovery: Spend) {
  const root = await projectRoot($)
  const now = await readCalibration($, root)
  await $.store.set(calibrationKey(root), { ...now, records: now.records.map(one => (one.at === after ? { ...one, recovery } : one)) })
}

// -- the prices --

function asPrice(value: unknown): ModelPrice | null {
  const held = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const { input, write5m, write1h, read, output } = held
  for (const one of [input, write5m, write1h, read, output]) if (!isAmount(one) || one <= 0) return null
  return { input: input as number, write5m: write5m as number, write1h: write1h as number, read: read as number, output: output as number }
}

// the prices in the store; the snapshot when it holds none that read.
async function readBook($: EngineInterface): Promise<PriceBook> {
  let value: unknown
  try {
    value = await $.store.get(PRICES)
  } catch {
    value = undefined
  }
  const held = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const models: Record<string, ModelPrice> = {}
  for (const [model, price] of Object.entries((typeof held.models === 'object' && held.models !== null ? held.models : {}) as object)) {
    const read = asPrice(price)
    if (read !== null) models[model] = read
  }
  if (!isAmount(held.at) || Object.keys(models).length === 0) {
    return { models: { ...SNAPSHOT }, at: SNAPSHOT_AT, source: 'snapshot', tried: null, failure: null, missing: {}, carried: {} }
  }
  const failure = (typeof held.failure === 'object' && held.failure !== null ? held.failure : {}) as Record<string, unknown>
  const missing = (typeof held.missing === 'object' && held.missing !== null ? held.missing : {}) as Record<string, unknown>
  const carried: Record<string, PriceSource> = {}
  for (const [model, from] of Object.entries((typeof held.carried === 'object' && held.carried !== null ? held.carried : {}) as object)) {
    const read = asSource(from)
    if (read !== null && model in models) carried[model] = read
  }
  return {
    models,
    at: held.at,
    source: held.source === 'page' ? 'page' : 'snapshot',
    tried: isAmount(held.tried) ? held.tried : null,
    failure: isAmount(failure.at) && typeof failure.why === 'string' ? { at: failure.at, why: failure.why } : null,
    missing: Object.fromEntries(Object.entries(missing).filter((entry): entry is [string, number] => isAmount(entry[1]))),
    carried,
  }
}

function asSource(value: unknown): PriceSource | null {
  const held = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  if (!isAmount(held.at) || (held.source !== 'page' && held.source !== 'snapshot')) return null
  return { source: held.source, at: held.at }
}

// the page's prices, and for each model it no longer lists the price the
// last stored book had, else the snapshot's: a retired model that records or
// a session still name keeps its price. each kept price names where it came
// from, for metrics.
function withDropped(page: Record<string, ModelPrice>, before: PriceBook): Pick<PriceBook, 'models' | 'carried'> {
  const models: Record<string, ModelPrice> = { ...page }
  const carried: Record<string, PriceSource> = {}
  for (const [model, price] of [...Object.entries(before.models), ...Object.entries(SNAPSHOT)]) {
    if (model in models) continue
    models[model] = price
    carried[model] = model in before.models ? (before.carried[model] ?? { source: before.source, at: before.at }) : { source: 'snapshot', at: SNAPSHOT_AT }
  }
  return { models, carried }
}

function tableCells(line: string): string[] | null {
  const row = line.trim()
  if (!row.startsWith('|')) return null
  return row
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map(cell => cell.trim())
}

// the pricing page's model table, read strictly: the header names the
// model and the five price columns, each row names a Claude model and parses
// to five positive prices per million tokens, and each price sits in a sane
// range against the base input price. a model with two rows (a price that
// changes with the prompt's size) takes the first: the ratios are the same.
// anything else fails the whole read, with why: a model reading the numbers
// could misread one digit unseen.
export function parsePrices(text: string): { models: Record<string, ModelPrice> } | { why: string } {
  const lines = text.split('\n')
  let at = -1
  let header: string[] = []
  for (const [i, line] of lines.entries()) {
    const cells = tableCells(line)
    const names = cells?.map(cell => cell.toLowerCase()) ?? []
    if (cells !== null && names[0] === 'model' && PRICE_COLUMNS.every(([, column]) => names.includes(column))) {
      at = i
      header = cells
      break
    }
  }
  if (at < 0) return { why: 'no table with the model and its five price columns' }
  const rule = tableCells(lines[at + 1] ?? '')
  if (rule === null || !rule.every(cell => /^:?-+:?$/.test(cell))) return { why: 'the price table has no rule under its header' }
  const index = new Map(header.map((cell, i) => [cell.toLowerCase(), i]))
  const models: Record<string, ModelPrice> = {}
  for (const line of lines.slice(at + 2)) {
    const cells = tableCells(line)
    if (cells === null) break
    const name = (cells[0] ?? '').replace(/\s*\(.*$/, '')
    if (cells.length !== header.length) return { why: `"${name}" has ${cells.length} cells, not ${header.length}` }
    const found = /^claude ([a-z]+) (\d+(?:\.\d+)?)$/i.exec(name)
    if (found === null) return { why: `"${name}" names no model the mod can read` }
    const price: ModelPrice = { input: 0, write5m: 0, write1h: 0, read: 0, output: 0 }
    for (const [key, column] of PRICE_COLUMNS) {
      const where = index.get(column) ?? 0
      const cell = cells[where] ?? ''
      const amount = /^\$(\d+(?:\.\d+)?) \/ MTok$/.exec(cell.replace(/<sup>.*?<\/sup>/g, '').trim())
      price[key] = amount === null ? 0 : Number(amount[1])
      if (!(price[key] > 0)) return { why: `"${name}" has no price under "${header[where] ?? column}": "${cell}"` }
    }
    for (const [key, what, low, high] of RATIOS) {
      const ratio = price[key] / price.input
      if (ratio < low || ratio > high) return { why: `"${name}" prices ${what} at ${Number(ratio.toFixed(3))} of an input token, out of range` }
    }
    const model = `claude-${(found[1] ?? '').toLowerCase()}-${(found[2] ?? '').replace('.', '-')}`
    if (!(model in models)) models[model] = price
  }
  if (Object.keys(models).length === 0) return { why: 'no model rows under its price columns' }
  return { models }
}

// fetches the pricing page and reads it. on any failure the last good
// prices stay, the store keeps why for metrics, and the transcript says so
// once, until a refresh works again.
async function refreshPrices($: EngineInterface): Promise<{ book: PriceBook } | { book: PriceBook; why: string }> {
  const now = await $.clock.now()
  let why: string
  try {
    const page = await $.http.fetch(PRICING_URL)
    const parsed = page.ok ? parsePrices(page.text) : null
    if (parsed !== null && 'models' in parsed) {
      // the models' try times stay: a model the page still lacks waits its day.
      const before = await readBook($)
      const book: PriceBook = { ...withDropped(parsed.models, before), at: now, source: 'page', tried: now, failure: null, missing: before.missing }
      await $.store.set(PRICES, book)
      return { book }
    }
    why = parsed === null ? `the pricing page answered HTTP ${page.status}` : `the pricing page did not parse: ${parsed.why}`
  } catch (error) {
    why = `the pricing page could not be fetched: ${reason(error)}`
  }
  const before = await readBook($)
  const book: PriceBook = { ...before, tried: now, failure: { at: now, why } }
  await $.store.set(PRICES, book)
  if (before.failure === null) log($, `could not refresh the model prices: ${why}. /auto-handoff ${METRICS_WORD} says which prices the mod keeps.`)
  return { book, why }
}

// at a session's start: the prices are fetched again after 30 days with no
// new model, and a failed try waits a day.
async function refreshIfDue($: EngineInterface) {
  const book = await readBook($)
  const now = await $.clock.now()
  if (now - book.at < REFRESH_AFTER) return
  if (book.tried !== null && now - book.tried < DAY) return
  await refreshPrices($)
}

async function hasPrice($: EngineInterface, model: string): Promise<boolean> {
  if (knownModels === null) knownModels = new Set(Object.keys((await readBook($)).models))
  return knownModels.has(model)
}

// a request on a model the prices lack fetches the page, once a day at most
// for that model; the page may not list it yet.
async function fetchForModel($: EngineInterface, model: string) {
  const book = await readBook($)
  knownModels = new Set(Object.keys(book.models))
  if (knownModels.has(model)) return
  const now = await $.clock.now()
  const last = book.missing[model]
  if (last !== undefined && now - last < DAY) return
  await $.store.set(PRICES, { ...book, missing: { ...book.missing, [model]: now } })
  const fetched = await refreshPrices($)
  // the prices still lack the model, whether the page read or the fetch
  // failed: the next try waits a day too. the time is written again because
  // another session's refresh, one that read the prices before this try
  // was written, may have dropped it while this fetch was out.
  if (!(model in fetched.book.models)) {
    await $.store.set(PRICES, { ...fetched.book, missing: { ...fetched.book.missing, [model]: now } })
  }
}

// a subscription reports its rate-limit windows; an API key reports none,
// and a gateway's spend limit is no subscription.
function isSubscription(limits: readonly SessionRateLimit[]): boolean {
  return limits.some(limit => limit.kind !== 'spend_limit')
}

type Weights = { output: number; write: number; read: number }

// a model's weights against one of its input tokens: a cache write at the
// 1-hour rate (a request's usage does not split it by lifetime), and on a
// subscription a cache read at the plan's weight.
function weightsOf(price: ModelPrice, isPlan: boolean): Weights {
  return {
    output: price.output / price.input,
    write: price.write1h / price.input,
    read: (price.read / price.input) * (isPlan ? PLAN_READ / PLAN_READ_LIST : 1),
  }
}

// -- the cost model --

type CostModel = { a: number; b: number; floor: number; cost: number; growth: number }

// what a request costs, on average over a context that lands at `landing`.
function costAt(model: CostModel, landing: number): number {
  return model.a + (model.b * (model.floor + landing)) / 2 + (model.cost * model.growth) / (landing - model.floor)
}

function cheapest(model: CostModel): number {
  return model.floor + Math.sqrt((2 * model.cost * model.growth) / model.b)
}

// the smallest landing whose cost is within `x` of the cheapest: the smaller
// root of b/2·u² − k·u + cost·growth = 0, u being the landing less the floor
// and k the cheapest cost times (1 + x), less a and b·floor.
function leftEdge(model: CostModel, x: number): number {
  const best = model.a + model.b * model.floor + Math.sqrt(2 * model.b * model.cost * model.growth)
  const k = (1 + x) * best - model.a - model.b * model.floor
  return model.floor + (k - Math.sqrt(k * k - 2 * model.b * model.cost * model.growth)) / model.b
}

function median(values: number[]): number | null {
  const sorted = [...values].sort((x, y) => x - y)
  if (sorted.length === 0) return null
  const middle = Math.floor(sorted.length / 2)
  const high = sorted[middle] as number
  return sorted.length % 2 === 1 ? high : ((sorted[middle - 1] as number) + high) / 2
}

type Calibrated = {
  model: CostModel
  gap: number
  // how many of the last 20 the gap is taken over: those neither idle nor
  // the operator's.
  led: number
  best: number
  edge: number
  raw: number
  // the figure on this window: `kept` held to its ceiling.
  figure: number
  // the figure the store keeps, held to the floor limit alone: the ceiling
  // is the window's, applied where the figure is used.
  kept: number
  lower: number
  upper: number
  window: number
  shapes: { shape: HandoffShape; count: number; floor: number; best: number }[]
}

// the figure from the last 20 records, or why there is none: too few
// records, or inputs that give no cheapest point. per shape, the floor of
// its latest handoff and the median of what its handoffs cost, the two
// mixed by how often the project uses each; growth, the landing gap and the
// base cost per request as medians; the carrying price from the tokens of
// context the records read. the figure is the 2% edge less the gap,
// rounded to 1K, then held to the limits: never under the latest floor plus
// 100K (so never under 100K either), never past the ceiling. on a small
// window the floor limit can be past the ceiling: the ceiling wins. the
// store keeps the figure before the ceiling (`kept`), which is the window's.
export function calibrate(
  records: HandoffRecord[],
  book: PriceBook,
  isPlan: boolean,
  window: number,
): { short: number } | { held: string } | Calibrated {
  const last = records.slice(-CALIBRATE_LAST)
  if (last.length < CALIBRATE_AFTER) return { short: last.length }
  const spends = last.flatMap(one => [one.spend, one.prep, one.summary, one.recovery ?? {}])
  const lacking = spends.flatMap(spend => Object.keys(spend)).find(model => book.models[model] === undefined)
  if (lacking !== undefined) return { held: `the prices have no model ${lacking}` }
  const weights = (model: string) => weightsOf(book.models[model] as ModelPrice, isPlan)
  const priced = (spend: Spend) =>
    Object.entries(spend).reduce((sum, [model, c]) => {
      const w = weights(model)
      return sum + c.input + w.output * c.output + w.write * c.write + w.read * c.read
    }, 0)
  const read = (spend: Spend) => Object.entries(spend).reduce((sum, [model, c]) => sum + weights(model).read * (c.input + c.read + c.write), 0)
  const size = (spend: Spend) => Object.values(spend).reduce((sum, c) => sum + c.input + c.read + c.write, 0)
  const shapes: { shape: HandoffShape; count: number; floor: number; cost: number }[] = []
  for (const shape of ['compact', 'clear'] as const) {
    const ofShape = last.filter(one => one.shape === shape)
    const latest = ofShape.filter(one => one.floor !== null).at(-1)
    const cost = median(ofShape.flatMap(one => (one.recovery === null ? [] : [priced(one.prep) + priced(one.summary) + priced(one.recovery)])))
    if (latest?.floor != null && cost !== null) shapes.push({ shape, count: ofShape.length, floor: latest.floor, cost })
  }
  if (shapes.length === 0) return { held: "no handoff's next context has run its first request yet" }
  const count = shapes.reduce((sum, one) => sum + one.count, 0)
  const growth = median(last.flatMap(one => (one.growth === null ? [] : [one.growth])))
  if (growth === null) return { held: 'no recorded context had two requests to measure its growth from' }
  const counted = last.filter(one => one.requests > 0 && size(one.spend) > 0)
  const a = median(counted.map(one => (priced(one.spend) - read(one.spend)) / one.requests))
  const model: CostModel = {
    a: a ?? 0,
    b: counted.reduce((sum, one) => sum + read(one.spend), 0) / counted.reduce((sum, one) => sum + size(one.spend), 0),
    floor: shapes.reduce((sum, one) => sum + one.count * one.floor, 0) / count,
    cost: shapes.reduce((sum, one) => sum + one.count * one.cost, 0) / count,
    growth,
  }
  // with no context that read a token, a and b have nothing to count from:
  // b is no number, so the edge is none. otherwise b is above 0, as every
  // price is. a handoff that cost nothing, or no growth, puts the edge at the
  // floor itself; a damaged store's growth can make the edge no number.
  const edge = leftEdge(model, TOLERANCE)
  if (!(model.cost > 0) || !(growth > 0) || !Number.isFinite(edge)) return { held: 'the records give no cheapest point' }
  // the gap is taken over the handoffs the figure led to: an idle handoff
  // lands where the context stood when the session went idle, and the
  // operator's own where the operator chose. one of the operator's that
  // landed under the figure would raise it, and the next, measured against
  // the higher figure, raise it again, toward the ceiling. with none among
  // the last 20, no gap is subtracted.
  const led = last.filter(one => !one.isIdle && !one.isOperators)
  const gap = median(led.map(one => one.landing - one.figure)) ?? 0
  const raw = edge - gap
  const lower = (last.filter(one => one.floor !== null).at(-1)?.floor ?? 0) + FLOOR_MARGIN
  const upper = ceilingTokens(window)
  const kept = Math.max(lower, Math.round(raw / 1000) * 1000)
  return {
    model,
    gap,
    led: led.length,
    best: cheapest(model),
    edge,
    raw,
    figure: Math.min(upper, kept),
    kept,
    lower,
    upper,
    window,
    shapes: shapes.map(one => ({ shape: one.shape, count: one.count, floor: one.floor, best: cheapest({ ...model, floor: one.floor, cost: one.cost }) })),
  }
}

// -- /auto-handoff metrics --

// /auto-handoff metrics: the calibration's figures, to anyone, in any mode;
// metrics refresh fetches the prices now, for anyone: it reads only
// Anthropic's page.
async function metricsCommand($: EngineInterface, value: string): Promise<{ text: string }> {
  if (value === REFRESH_WORD) return { text: await refreshAnswer($) }
  if (value !== '') return { text: USAGE }
  return { text: await metricsText($) }
}

async function refreshAnswer($: EngineInterface): Promise<string> {
  let fetched: Awaited<ReturnType<typeof refreshPrices>>
  try {
    fetched = await refreshPrices($)
  } catch (error) {
    // the plugin's store would not keep what the refresh found, or why it
    // failed: the store still holds the prices the mod had.
    return `Could not refresh the model prices: the plugin's store could not keep them: ${reason(error)}. The mod keeps its prices: ${pricesSource(await readBook($))}.`
  }
  if ('why' in fetched) return `Could not refresh the model prices: ${fetched.why}. The mod keeps its prices: ${pricesSource(fetched.book)}.`
  const read = Object.keys(fetched.book.models).filter(model => fetched.book.carried[model] === undefined)
  return `Refreshed the model prices from Anthropic's pricing page: ${read.length} models, read ${day(fetched.book.at)}.`
}

// a date as "2026-10-17", in UTC.
function day(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

function pricesSource(from: PriceSource): string {
  return from.source === 'snapshot'
    ? `list prices from the snapshot the mod ships, dated ${SNAPSHOT_DATE}`
    : `list prices from Anthropic's pricing page, read ${day(from.at)}`
}

// tokens for the metrics: millions, thousands, or thousands with two decimals.
export function amount(tokens: number): string {
  if (Math.abs(tokens) >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`
  if (Math.abs(tokens) >= 10_000) return kilo(tokens)
  return `${(tokens / 1000).toFixed(2)}K`
}

export function weight(value: number): string {
  return String(Number(value.toFixed(4)))
}

async function metricsText($: EngineInterface): Promise<string> {
  const root = await projectRoot($)
  const setting = await readSetting($)
  const now = await readCalibration($, root)
  const book = await readBook($)
  const { context, rateLimits } = await $.session.usage()
  // with no reading yet, the account the last calculation saw.
  const isPlan = rateLimits.length > 0 ? isSubscription(rateLimits) : now.isPlan === true
  const last = now.records.slice(-CALIBRATE_LAST)
  const lines = ['Auto-handoff metrics for this project.', `The context target is ${await targetState($, setting)}`]
  const result = calibrate(now.records, book, isPlan, context.window)
  if ('short' in result) {
    lines.push(`Auto engages after ${CALIBRATE_AFTER} handoffs: ${result.short} of ${CALIBRATE_AFTER} so far. Until then the figure stays at ${BOOTSTRAP}.`)
  } else if ('held' in result) lines.push(`Auto holds the figure it has: ${result.held}.`)
  else lines.push(...costTable(result, last))
  const models = [...new Set(last.flatMap(one => [one.spend, one.prep, one.summary, one.recovery ?? {}].flatMap(spend => Object.keys(spend))))].sort()
  if (models.length > 0) {
    lines.push('Weights, per input token of each model:')
    for (const model of models) {
      const price = book.models[model]
      if (price === undefined) {
        lines.push(`${model}: no prices`)
        continue
      }
      const w = weightsOf(price, isPlan)
      lines.push(`${model}: output ${weight(w.output)}, cache write ${weight(w.write)} (the 1-hour rate), cache read ${weight(w.read)}`)
    }
  }
  // a price a refresh kept for a model the page no longer lists names its own source.
  const kept = models.flatMap(model => {
    const from = book.carried[model]
    return from === undefined ? [] : [`; for ${model}, ${pricesSource(from)}`]
  })
  lines.push(`Prices: ${pricesSource(book)}${kept.join('')}.`)
  lines.push(
    isPlan
      ? `This account is on a subscription (it reports rate-limit windows), so a cache read counts ${weight(PLAN_READ / PLAN_READ_LIST)} ` +
          `of its list price: the plan weight, ${PLAN_READ} of an input token on Opus 5.5, measured ${PLAN_READ_DATE}.`
      : 'This account uses an API key (it reports no subscription rate-limit windows), so list prices apply.',
  )
  if (book.failure !== null) lines.push(`The last refresh failed on ${day(book.failure.at)}: ${book.failure.why}.`)
  return lines.join('\n')
}

// the inputs, the table from the floor to the window with the 2% edge and
// the cheapest marked, and the figure auto sets.
function costTable(result: Calibrated, last: HandoffRecord[]): string[] {
  const { model, gap } = result
  // the handoffs the gap leaves out, each kind with its count and why.
  const idle = last.filter(one => one.isIdle).length
  const operators = last.filter(one => !one.isIdle && one.isOperators).length
  const whys = [...(idle > 0 ? [IDLE_WHY] : []), ...(operators > 0 ? [OPERATOR_WHY] : [])]
  const leftOut = [...(idle > 0 ? [`${idle} idle: ${IDLE_WHY}`] : []), ...(operators > 0 ? [`${operators} of the operator's: ${OPERATOR_WHY}`] : [])]
  const tally = (['compact', 'clear'] as const)
    .map(shape => [shape, last.filter(one => one.shape === shape).length] as const)
    .filter(([, n]) => n > 0)
    .map(([shape, n]) => `${n} ${shape}`)
    .join(', ')
  const best = costAt(model, result.best)
  const row = (landing: number, mark: string) =>
    `${kilo(landing).padStart(8)}${kilo(landing - gap).padStart(8)}` +
    `${`+${(Math.max(0, costAt(model, landing) / best - 1) * 100).toFixed(2)}%`.padStart(9)}` +
    `${String(Math.round((PER_REQUESTS * model.growth) / (landing - model.floor))).padStart(9)}${mark}`
  const rows: [number, string][] = [
    [result.edge, `  <- the ${TOLERANCE * 100}% edge`],
    [result.best, '  <- the cheapest'],
  ]
  for (let landing = (Math.floor(model.floor / TABLE_STEP) + 1) * TABLE_STEP; landing <= result.window; landing += TABLE_STEP) rows.push([landing, ''])
  const rounded = Math.round(result.raw / 1000) * 1000
  return [
    `Handoffs recorded: ${last.length} (${tally}); the figure uses the last ${CALIBRATE_LAST}.`,
    'Inputs, in weighted tokens (input tokens of each model, at the weights below):',
    `floor ${kilo(model.floor)}: the latest floor of each shape, mixed by count (${result.shapes.map(one => `${one.shape} ${kilo(one.floor)}`).join(', ')})`,
    result.led === 0
      ? `landing gap none: none of the ${last.length} handoffs was led by the figure (${whys.join('; ')}), so no gap is subtracted`
      : `landing gap ${gap >= 0 ? '+' : ''}${kilo(gap)}: the median of how far past the figure in force a handoff landed, ` +
        `over ${result.led} of the ${last.length} handoffs` +
        `${leftOut.length > 0 ? `, leaving out ${leftOut.join(', and ')}, not past the figure` : ''}`,
    `handoff cost ${amount(model.cost)}: the median of prep, summary and recovery, mixed by count`,
    `growth ${amount(model.growth)} tokens per request: the median`,
    `carrying price ${model.b.toFixed(3)}: what reading one token of context costs, per request`,
    `base cost ${amount(model.a)} per request: the median of what a request costs besides reading its context`,
    'Cost per request by where a handoff lands, against the cheapest:',
    `${'lands'.padStart(8)}${'figure'.padStart(8)}${'cost'.padStart(9)} handoffs per 10,000 requests`,
    ...rows.sort((x, y) => x[0] - y[0]).map(([landing, mark]) => row(landing, mark)),
    result.figure > rounded
      ? `The ${TOLERANCE * 100}% edge less the gap comes to ${kilo(result.raw)}, under the latest floor plus ${kilo(FLOOR_MARGIN)} ` +
        `(${kilo(result.lower)})` +
        // a floor limit past the ceiling: the ceiling sets the figure.
        `${result.figure < result.lower ? `, which is past the ceiling, ${CEILING_PERCENT}% of the window (${kilo(result.upper)})` : ''}` +
        `, so the figure is ${kilo(result.figure)}.`
      : result.figure < rounded
        ? `The ${TOLERANCE * 100}% edge less the gap comes to ${kilo(result.raw)}, past the ceiling, ${CEILING_PERCENT}% of the window ` +
          `(${kilo(result.upper)}), so the figure is ${kilo(result.figure)}.`
        : `Auto sets the figure at the ${TOLERANCE * 100}% edge less the gap: ${kilo(result.figure)}.`,
    `Each shape's cheapest landing: ${result.shapes.map(one => `${one.shape} ${kilo(one.best)}`).join(', ')}.`,
  ]
}

// -- arming, and who asked --

// a deny from the permission system (settings rules, managed policy) stops
// the tool. ask counts as allowed: the tool never prompts.
async function permissionDenied($: EngineInterface, tool: string, input: Record<string, unknown>): Promise<string | null> {
  const verdict = await $.tool.check({ tool, input })
  if (verdict.decision !== 'deny') return null
  return (
    `A permission rule denies this tool${verdict.rule ? ` (${verdict.rule})` : ''}` +
    `${verdict.reason ? `: ${verdict.reason}` : ''}. Do not retry; tell the operator.`
  )
}

// is the running main turn the one the operator's /handoff started? the
// turn the mod's retry message started holds the permission of the
// operator's failed handoff, and no other turn does.
async function operatorAsked($: EngineInterface): Promise<boolean> {
  const { value: held } = await $.state.get(grant)
  const { value: asked } = await $.state.get(retry)
  const { value: current } = await $.state.get(turn)
  if (asked?.held.by === 'operator' && asked.turnId !== null && asked.turnId === current) return true
  return held != null && held.turnId !== null && held.turnId === current
}

// the operator typed /handoff. the engine runs a typed command once the
// session is idle, so the turn it starts is the next to begin (turn.start
// binds it), even when it was typed over a running turn. set before next(e):
// that turn may begin inside it. /handoff clear and /handoff compact name the
// shape; a bare /handoff, or any other word, leaves it to claude.
// the skill's command has two names: `handoff` where the plugin loads from a
// folder in ~/.claude/skills/, and `auto-handoff:handoff` where it is
// installed from a marketplace, which prefixes a plugin's skills with its
// name; typing /handoff runs the prefixed one there (measured live, Claude
// Code 2.1.300).
const HANDOFF_COMMANDS = ['handoff', 'auto-handoff:handoff'] as const
const grantFromCommand: Hook<'command.run'> = async ($, e, next) => {
  if (OPERATOR.has(e.origin.kind)) {
    const word = e.args.trim().toLowerCase()
    await $.state.set(grant, SHAPES.has(word) ? { turnId: null, shape: word as HandoffShape } : { turnId: null })
  }
  return next(e)
}

// the shape the operator named for the running main turn: in the turn the
// operator's /handoff started, in the turn of the retry message for that
// handoff, and in a turn that holds it (a re-arm). null when the operator
// named none, or the turn is not known: claude's choice decides.
async function namedShape($: EngineInterface): Promise<HandoffShape | null> {
  const { value: current } = await $.state.get(turn)
  if (current == null) return null
  const { value: held } = await $.state.get(grant)
  if (held?.turnId === current && held.shape !== undefined) return held.shape
  const { value: asked } = await $.state.get(retry)
  if (asked?.turnId === current && asked.held.isShapeNamed) return asked.held.shape
  const { value: armed } = await $.state.get(pending)
  if (armed?.turnId === current && armed.isShapeNamed) return armed.shape
  return null
}

// the handoff armed in the running main turn; null when there is none.
async function armedNow($: EngineInterface): Promise<PendingHandoff | null> {
  const { value: held } = await $.state.get(pending)
  const { value: current } = await $.state.get(turn)
  return held != null && held.turnId !== null && held.turnId === current ? held : null
}

// the subagents still at work, by name; none when the list fails.
async function runningAgents($: EngineInterface): Promise<string[]> {
  let agents: AgentInfo[]
  try {
    agents = await $.agent.list()
  } catch {
    return []
  }
  return agents
    .filter(agent => AT_WORK.has(agent.status))
    .map(agent => (agent.name ?? agent.description).replace(CONTROL, '').replace(/\s+/g, ' ').trim().slice(0, 80) || agent.type)
}

function subagents(names: string[], verb: 'is' | 'was'): string {
  const count = names.length === 1 ? `1 subagent ${verb}` : `${names.length} subagents ${verb === 'is' ? 'are' : 'were'}`
  return `${count} still running: ${names.join(', ')}.`
}

// running subagents never hold a handoff back. they keep working, and
// their results arrive after the compaction.
function stillRunning(names: string[]): string {
  return (
    `${subagents(names, 'is')} ${names.length === 1 ? 'It keeps' : 'They keep'} working, and ` +
    `${names.length === 1 ? 'its' : 'their'} results will arrive after the compaction. `
  )
}

const armHandoff: MatchedHook<'tool.call', { tool: typeof TOOL }> = async ($, e) => {
  if (isInert) return { deny: INERT }
  if (e.agentId !== undefined) return { deny: SUBAGENT_DENY }
  const denied = await permissionDenied($, TOOL, {
    retention_hint: e.retention_hint,
    continuation_prompt: e.continuation_prompt,
    ...(e.shape === undefined ? {} : { shape: e.shape }),
  })
  if (denied !== null) return { deny: denied }
  if (e.shape !== undefined && (typeof e.shape !== 'string' || !SHAPES.has(e.shape))) {
    return { deny: 'shape must be clear or compact, or left out for compact. Fix it and call again.' }
  }
  // the operator's named shape wins over claude's. a handoff in the turn the
  // idle request started compacts: a clear would start the cleared
  // conversation's first turn at once, with the operator away.
  const named = await namedShape($)
  const isIdle = await isIdleTurn($)
  const shape: HandoffShape = named ?? (isIdle ? 'compact' : ((e.shape as HandoffShape | undefined) ?? 'compact'))
  // a compact needs the hint; a clear uses one if it compacts instead.
  const hint = shape === 'compact' || e.retention_hint !== undefined ? clean(e.retention_hint, 'retention_hint', HINT_MAX) : null
  if (hint !== null && 'refusal' in hint) {
    // claude asked for a clear, or left the shape out, and the operator's compact needs the hint.
    const overruled =
      named === 'compact' && e.shape !== 'compact'
        ? ' The operator named the shape: compact, which needs one.'
        : isIdle && e.shape === 'clear'
          ? ' An idle handoff compacts, which needs one.'
          : ''
    return { deny: hint.refusal + overruled }
  }
  const continuation = clean(e.continuation_prompt, 'continuation_prompt')
  if ('refusal' in continuation) return { deny: continuation.refusal }
  const command = (hint === null ? null : commandLike(hint.text, 'retention_hint')) ?? commandLike(continuation.text, 'continuation_prompt')
  if (command !== null) return { deny: command }
  // an arm crosses at the end of its own turn, so the turn must be known.
  const { value: current } = await $.state.get(turn)
  if (current == null) return { deny: NO_TURN }

  // a re-arm in a turn that holds the operator's handoff stays the
  // operator's: the turn that won a turn end holds it over (holdOver), and
  // its note asks claude to re-arm after more work. it grants nothing new:
  // that handoff crosses at this turn's end anyway.
  const { value, version } = await $.state.get(pending)
  const isOperators = value?.by === 'operator' && value.turnId === current
  const by = isOperators || (await operatorAsked($)) ? 'operator' : 'claude'
  if (by === 'claude' && !(await isOn($))) return { deny: DENIED }
  const copy = await saveCopy($, shape, hint?.text ?? null, continuation.text)
  const armed: PendingHandoff = {
    retentionHint: hint?.text ?? null,
    continuationPrompt: continuation.text,
    shape,
    ...(named === null ? {} : { isShapeNamed: true }),
    by,
    turnId: current,
    copy,
    ...(isIdle ? { isIdle: true } : {}),
  }
  const { isSet } = await $.state.set(pending, armed, { ifVersion: version })
  if (!isSet) return { deny: 'Another handoff call landed at the same moment. Call it again.' }
  const names = await runningAgents($)
  return {
    result:
      (value && value.turnId === armed.turnId ? 'Re-armed: these payloads replace the earlier ones. ' : 'Armed. ') +
      (names.length > 0 ? stillRunning(names) : '') +
      (named === null ? '' : `The operator named the shape: ${named}. `) +
      (isIdle ? IDLE_ARMED : '') +
      'End your turn now: no more tool calls and no more work. ' +
      (shape === 'clear'
        ? 'When the turn ends, the session clears, and your continuation prompt starts the cleared conversation, ' +
          'which holds nothing else from this one. If the mod cannot clear cleanly then, it compacts instead, ' +
          `${armed.retentionHint === null ? 'without a retention hint' : 'with your retention hint'}, and says why.`
        : isIdle
          ? 'When the turn ends, the session compacts with your retention hint.'
          : 'When the turn ends, the session compacts with your retention hint, and your continuation prompt reaches the next turn: ' +
            'it starts that turn, or it comes with other input that starts it first.'),
  }
}

// is the running main turn the one the idle request started?
async function isIdleTurn($: EngineInterface): Promise<boolean> {
  const { value: asked } = await $.state.get(idle)
  const { value: current } = await $.state.get(turn)
  return asked != null && asked.turnId !== null && asked.turnId === current
}

// -- the /goal's check, its watch and the version trip-wire --

async function claudeVersion($: EngineInterface): Promise<string | null> {
  try {
    return (await $.session.version()).version
  } catch {
    return null
  }
}

// the plugin's store record of the path a /goal's check takes to the mod;
// null when there is none, or it does not read as one.
async function readGoalPath($: EngineInterface): Promise<GoalPath | null> {
  let value: unknown
  try {
    value = await $.store.get(GOAL_PATH)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null) return null
  const held = value as Record<string, unknown>
  if (typeof held.verifiedOn !== 'string' || typeof held.verifiedAt !== 'number') return null
  return {
    verifiedOn: held.verifiedOn,
    verifiedAt: held.verifiedAt,
    ...(typeof held.notedOn === 'string' ? { notedOn: held.notedOn } : {}),
    // kept through the version note's rewrite: a canary run takes only the
    // record its own session wrote.
    ...(typeof held.verifiedIn === 'string' ? { verifiedIn: held.verifiedIn } : {}),
  }
}

// the version trip-wire, at session start. on a Claude Code version other
// than the one the path was last verified on, the transcript says so, and
// claude is told once per version (versionNote).
async function checkVersion($: EngineInterface) {
  const version = await claudeVersion($)
  if (version === null) return
  const record = await readGoalPath($)
  const verifiedOn = record?.verifiedOn ?? GOAL_PATH_VERIFIED_ON
  if (version === verifiedOn) return
  log(
    $,
    `the /goal support was last verified on Claude Code ${verifiedOn}, and this session runs ${version}. ` +
      "It is verified again at the next handoff that sets a /goal's check aside and crosses.",
  )
  if (record?.notedOn !== version) await $.state.set(tripwire, { version, verifiedOn })
}

// the trip-wire's note for claude, on the first main-thread tool result;
// null when none is due. the store keeps that it was given for this version.
async function versionNote($: EngineInterface): Promise<string | null> {
  const { value: due, version } = await $.state.get(tripwire)
  if (!due || !(await $.state.set(tripwire, null, { ifVersion: version })).isSet) return null
  try {
    const record = await readGoalPath($)
    await $.store.set(GOAL_PATH, { ...(record ?? { verifiedOn: GOAL_PATH_VERIFIED_ON, verifiedAt: 0 }), notedOn: due.version })
  } catch (error) {
    log($, `could not keep the version note in the plugin's store: ${reason(error)}`)
  }
  return (
    'auto-handoff relies on a path that Claude Code does not document: a /goal\'s check passes through plugins, ' +
    'so the mod can set it aside while a handoff is armed. ' +
    `The path was last verified on Claude Code ${due.verifiedOn}, and this session runs ${due.version}. ` +
    'Tell the operator in one line, once. If a /goal sends you back after you arm a handoff, follow the handoff skill\'s /goal step.'
  )
}

// the watch starts at the first turn end of a turn that armed a handoff and
// runs to the turn's end, so a re-arm after claude was sent back never hides
// that the turn went on.
function freshWatch(turnId: string): GoalWatch {
  return { turnId, stops: 0, dropped: 0, last: null, passed: null, isQuiet: false, isInterjected: false, isAlerted: false }
}

// the turn went on after a turn end with no background work (where a /goal
// checks), and no input delivered into the turn explains it: something sent
// claude back past the mod. once per turn.
function hasGoneOn(held: GoalWatch): boolean {
  return held.isQuiet && !held.isInterjected && !held.isAlerted
}

// says that the turn went on (hasGoneOn): another Stop hook, or a /goal whose
// check the mod no longer sets aside, sent claude back. the mod cannot tell
// which, so the transcript says what it saw, the record in its folder gets a
// line, and the note it returns asks claude, who saw the message.
async function wentOn($: EngineInterface, held: GoalWatch, version: number): Promise<string | null> {
  if (!(await $.state.set(watch, { ...held, isAlerted: true }, { ifVersion: version })).isSet) return null
  const running = (await claudeVersion($)) ?? 'unknown'
  const saw =
    held.last === 'dropped'
      ? "the mod had set a /goal's check aside there"
      : held.last === 'passed'
        ? `the mod let another hook's block through there: "${held.passed ?? ''}"`
        : 'the mod saw no block there'
  let where = ''
  try {
    const root = await projectRoot($)
    const path = await statePath($, root, GOAL_RECORD)
    const before = (await $.fs.exists(path)) ? await $.fs.read(path) : ''
    const line = JSON.stringify({
      at: new Date(await $.clock.now()).toISOString(),
      version: running,
      turnId: held.turnId,
      saw: held.last ?? 'none',
      ...(held.passed === null ? {} : { block: held.passed }),
    })
    await ensureFolder($, root)
    await $.fs.write(path, `${before}${line}\n`)
    where = ` Record: ${path}.`
  } catch (error) {
    where = ` The record could not be written: ${reason(error)}.`
  }
  log(
    $,
    `a turn with an armed handoff went on after a turn end (Claude Code ${running}): ${saw}. ` +
      'Another Stop hook may have sent Claude back. If a /goal did, the way Claude Code passes its check to plugins has changed.' +
      where,
  )
  return (
    'auto-handoff: your turn went on after you armed the handoff, so something sent you back. ' +
    'If it was your /goal\'s message ("Stop hook feedback:" and the goal\'s condition in square brackets), ' +
    'the mod did not set it aside as it should. Then follow the handoff skill\'s /goal step, and when you end your turn, ' +
    "tell the operator in one line: auto-handoff did not set the /goal's check aside, so Claude Code may have changed. " +
    'If something else sent you back, ignore this note.'
  )
}

// at the end of a turn that armed a handoff, a /goal's check is set aside:
// the turn ends, the handoff crosses, and the goal checks again after it.
// any other block passes. a handoff that will not cross (claude's own, with
// auto-handoff off) leaves the check alone. the watch keeps what each turn
// end held, so a turn that goes on anyway is noticed (wentOn). `isQuiet`: no
// background work runs, so a /goal checks at this turn end.
async function setGoalAside(
  $: EngineInterface,
  isQuiet: boolean,
  result: ClassicResultOf['classic.Stop'],
): Promise<ClassicResultOf['classic.Stop']> {
  const armed = await armedNow($)
  if (armed === null || armed.turnId === null || (armed.by === 'claude' && !(await isOn($)))) {
    // the set-aside no longer covers this turn end (the arm was cancelled, or
    // auto-handoff went off), but the watch still counts it, so a turn that
    // went on is never taken as verified.
    const { value: current } = await $.state.get(turn)
    const { value: watched, version } = await $.state.get(watch)
    if (watched && watched.turnId === current) {
      await $.state.set(watch, { ...watched, stops: watched.stops + 1 }, { ifVersion: version })
    }
    return result
  }
  const isGoal = result.block !== undefined && GOAL_BLOCK.test(result.block)
  const { value: watched, version } = await $.state.get(watch)
  const held = watched?.turnId === armed.turnId ? watched : freshWatch(armed.turnId)
  // a second turn end: the turn went on after the last one.
  const isAlerted = hasGoneOn(held) ? (await wentOn($, held, version)) !== null : held.isAlerted
  await $.state.set(watch, {
    ...held,
    isAlerted,
    stops: held.stops + 1,
    dropped: held.dropped + (isGoal ? 1 : 0),
    last: isGoal ? 'dropped' : result.block !== undefined ? 'passed' : 'none',
    passed: isGoal || result.block === undefined ? null : result.block.replace(/\s+/g, ' ').slice(0, QUOTE_MAX),
    isQuiet,
    isInterjected: false,
  })
  if (!isGoal) return result
  log($, "set the /goal's check aside at this turn end, so the armed handoff crosses; the goal checks again after it.")
  const { block: _aside, ...rest } = result
  return rest
}

// a main-thread tool call in a turn that went on: the note for claude, or
// null. the mod's own tools never come here: their hooks answer without
// next, so the generic tool.call hook does not run for them, and a re-arm
// is never the turn going on.
async function goalNote($: EngineInterface): Promise<string | null> {
  const armed = await armedNow($)
  if (armed === null) return null
  const { value: held, version } = await $.state.get(watch)
  if (!held || held.turnId !== armed.turnId || !hasGoneOn(held)) return null
  return wentOn($, held, version)
}

// the watch ends with its turn. a turn that ended at its first turn end
// since the arm, where the mod set a /goal's check aside, and that never
// went on, shows that the path works on this version: the plugin's store
// keeps the version.
async function settleWatch($: EngineInterface, turnId: string, ending: string) {
  const { value: held } = await $.state.get(watch)
  if (!held || held.turnId !== turnId) return
  await $.state.set(watch, null)
  if (ending !== 'answer' || held.stops !== 1 || held.dropped !== 1 || held.isAlerted) return
  const version = await claudeVersion($)
  if (version === null) return
  try {
    const record = await readGoalPath($)
    // the session's id goes with it: every session of the plugin shares the
    // store, so a canary tells its own session's record by it.
    const verifiedIn = await $.session.id()
    await $.store.set(GOAL_PATH, { ...(record ?? {}), verifiedOn: version, verifiedAt: await $.clock.now(), verifiedIn })
    if ((record?.verifiedOn ?? GOAL_PATH_VERIFIED_ON) !== version) {
      log($, `the /goal support is verified on Claude Code ${version}: setting a /goal's check aside ended the turn.`)
    }
  } catch (error) {
    log($, `could not keep the verified version in the plugin's store: ${reason(error)}`)
  }
}

// a /goal checks at each turn end whether it is met; while it is not, its
// block sends claude back to work, and an armed handoff cannot cross. so
// at the end of a turn that armed a handoff, the mod sets a /goal's check
// aside (setGoalAside). this hook runs at every turn end of the session:
// if its own work fails, the turn end goes on as it was.
const goalCheck: Hook<'classic.Stop'> = async ($, e, next) => {
  const result = await next(e)
  if (isInert || e.agent_id !== undefined) return result
  const check = result.block === undefined ? null : GOAL_BLOCK.exec(result.block)
  stopSeen = {
    tasks: e.background_tasks === undefined ? null : e.background_tasks.map(task => task.type),
    crons: e.session_crons === undefined ? null : e.session_crons.length,
    mode: e.permission_mode ?? null,
    transcript: e.transcript_path,
    isBlocked: result.block !== undefined,
    goal: check === null ? null : check[0].slice(1, -3),
  }
  try {
    return await setGoalAside($, (e.background_tasks ?? []).length === 0, result)
  } catch (error) {
    log($, `the turn end's check failed: ${reason(error)}`)
    return result
  }
}

// -- messages for claude --

// a message to claude as a turn of its own. never awaited from a hook: it
// resolves when its turn starts, which waits for the hook to return. `lost`
// runs when it does not enter.
function send($: EngineInterface, text: string, what: string, lost?: () => Promise<void>) {
  void $.prompt
    .submit({ text })
    .then(
      async sent => {
        if (sent.drop === undefined) return
        log($, `${what} was refused: ${sent.drop}`)
        await lost?.()
      },
      async error => {
        log($, `${what} failed: ${reason(error)}`)
        await lost?.()
      },
    )
    .catch(error => log($, `${what}: ${reason(error)}`))
}

// a message to claude about a handoff (`what` names it in the log). with no
// main turn running or about to start, it is sent as a turn of its own. while
// one runs, or one may be about to, it is not: a prompt submitted then waits
// in the engine's queue for a real turn end, under /goal often the next
// arming turn's, and enters ahead of that crossing's compaction. a
// turn may be about to start when a prompt is on its way (`entering`), and
// at a turn end (`isTurnComing`: the engine said a turn is in flight, or it
// may have dequeued input whose turn starts only after the turn-end hooks,
// with no sign the mod can see). the message rides on that turn's next
// main-thread tool result instead (messageNote), or waits for its end; if no
// turn starts, the message timer sends it. `fill`: the handoff whose next
// step goes in the prompt box if the message, sent, does not enter.
async function tell($: EngineInterface, text: string, what: string, fill: PendingMessage['fill'], { isTurnComing = false } = {}) {
  const { value: running } = await $.state.get(turn)
  if (running == null && !isTurnComing && entering === 0) {
    sendMessage($, { text, what, fill })
    return
  }
  await $.state.set(message, { text, what, fill })
  waitForTurn($, text)
}

// the message timer: if no turn takes the held message, it goes from there.
function waitForTurn($: EngineInterface, text: string) {
  messageTimer?.cancel()
  messageTimer = $.clock.after(HOLD_WAIT, () => void tellIfIdle($, text))
}

// sends a message as a turn of its own: from a timer, or from a callback
// once a prompt settled, never from a turn end.
function sendMessage($: EngineInterface, due: PendingMessage) {
  const { fill } = due
  send($, due.text, due.what, fill === null ? undefined : () => fillBox($, fill.held, fill.hasCompacted))
}

// a held message, on the first main-thread tool result since; null when none.
async function messageNote($: EngineInterface): Promise<string | null> {
  const { value: due, version } = await $.state.get(message)
  if (!due || !(await $.state.set(message, null, { ifVersion: version })).isSet) return null
  return `auto-handoff: ${due.text}`
}

// a held message at the end of the main turn it waited for, which made no
// tool call since. a turn that armed a new handoff makes it moot: the new
// handoff crosses, or fails with a message of its own. otherwise it is not
// sent from here, where a turn may be about to start (see tell): it waits for
// the next turn, and the message timer sends it if none starts.
async function messageAtTurnEnd($: EngineInterface, isArmed: boolean) {
  const { value: due, version } = await $.state.get(message)
  if (!due) return
  if (!isArmed) {
    waitForTurn($, due.text)
    return
  }
  if (!(await $.state.set(message, null, { ifVersion: version })).isSet) return
  log($, `${due.what} was not sent: Claude armed a new handoff in the turn it waited for.`)
}

// the message timer: no turn started to take the message, so it goes now.
// from a timer the engine skips this mod's prompt hook, as for a resend. a
// prompt on its way may still start a turn, so the timer waits again.
async function tellIfIdle($: EngineInterface, text: string) {
  messageTimer = null
  const { value: running } = await $.state.get(turn)
  if (running != null) return
  if (entering > 0) {
    waitForTurn($, text)
    return
  }
  const { value: due, version } = await $.state.get(message)
  if (due?.text !== text || !(await $.state.set(message, null, { ifVersion: version })).isSet) return
  sendMessage($, due)
}

// -- failures, retries, and handing the prompts back --

async function countFailure($: EngineInterface): Promise<number> {
  const { value } = await $.state.get(failures)
  const count = (value ?? 0) + 1
  await $.state.set(failures, count)
  return count
}

// the wait before the next try, after `count` failures in a row.
function retryDelay(count: number): number {
  return RETRY_DELAYS[Math.min(count, RETRY_DELAYS.length) - 1] ?? 0
}

function duration(ms: number): string {
  return ms < 60_000 ? `${ms / 1000} seconds` : `${ms / 60_000} minute${ms === 60_000 ? '' : 's'}`
}

// the next step goes in the prompt box only when the box is empty, so a
// draft is never lost, and the log says whether it landed.
async function fillBox($: EngineInterface, held: PendingHandoff, hasCompacted: boolean) {
  // a clear-shaped handoff's first step is /clear, and the continuation
  // follows; once the mod compacts it instead, /compact, with the hint if
  // it has one.
  const isClear = held.shape === 'clear' && held.compactingInstead === undefined
  const first = isClear ? '/clear' : `/compact ${held.retentionHint ?? ''}`.trim()
  const step = hasCompacted
    ? 'the continuation prompt'
    : isClear
      ? '/clear'
      : held.retentionHint === null
        ? '/compact'
        : '/compact with the retention hint'
  if ((await $.prompt.read()).text.trim() !== '') {
    log($, `The prompt box holds a draft, so ${step} was not put there.`)
    return
  }
  // append: a draft typed since the read stays, ahead of the text.
  const filled = await $.prompt
    .fill({ text: hasCompacted ? held.continuationPrompt : first, mode: 'append' })
    .catch(() => undefined)
  log(
    $,
    filled?.isFilled
      ? `The prompt box holds ${step}${hasCompacted ? '' : '; send the continuation prompt after it'}.`
      : `The prompt box did not take ${step}${filled?.refusal ? ` (${filled.refusal})` : ''}.`,
  )
}

// a prompt goes to the transcript a line per row, so its lines stay apart,
// and a line longer than the terminal draws goes in rows of that size.
function logPrompt($: EngineInterface, label: string, text: string) {
  log($, `${label}:`)
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    const chars = [...line]
    for (let at = 0; at < chars.length; at += ROW_MAX) log($, chars.slice(at, at + ROW_MAX).join(''))
  }
}

// gives the prompts back to the operator: both go in the
// transcript. the prompt box gets the next step only when `isFilling`: the
// operator stopped the handoff, or nothing else will act on the prompts.
// otherwise the last line says why the box is left alone: `instead`, or
// that claude is told to keep working.
async function handBack(
  $: EngineInterface,
  why: string,
  held: PendingHandoff,
  { hasCompacted, isFilling, instead }: { hasCompacted: boolean; isFilling: boolean; instead?: string },
) {
  try {
    $.ui.toast(`handoff stopped: ${why}`)
    log(
      $,
      `handoff stopped: ${why}. ` +
        // the handoff's own compaction: an automatic one may have run in the
        // turn anyway.
        (hasCompacted ? 'The handoff compacted; the continuation prompt was not sent.' : 'The handoff did not compact.'),
    )
    if (held.retentionHint !== null) logPrompt($, 'retention hint', held.retentionHint)
    logPrompt($, 'continuation prompt', held.continuationPrompt)
    // the path the arm saved, in full: a worktree's session keeps its copy in
    // the main checkout, and after a clear the session id is no longer the
    // one the copy is named for. a handoff held from before this field
    // existed names none.
    if (held.copy) log($, `Both prompts are also in ${held.copy}.`)
    if (isFilling) await fillBox($, held, hasCompacted)
    else log($, instead ?? 'Claude is told to keep working, so the prompt box is left alone.')
  } catch (error) {
    log($, `the handoff could not finish handing the prompts back: ${reason(error)}`)
  }
}

async function clearRetry($: EngineInterface) {
  retryTimer?.cancel()
  retryTimer = null
  await $.state.set(retry, null)
}

// a handoff that failed before anything was compacted. claude is
// told why and tries again, after a wait that grows with the failures in a
// row; after a safety refusal it is asked to rewrite both prompts, and a
// second refusal in a row stops. at the limit claude is told to stop and
// keep working, and the prompts go back to the operator, in the box only if
// that message does not enter. the count resets only when a handoff
// crosses, so a blocker that never clears costs at most the limit per
// session. claude's own handoff is not retried while auto-handoff is off.
// the retry message carries the operator's permission into its own turn,
// and no other (see turn.start). a compaction that cannot bring the
// context under the window is never retried: every message to claude would
// fail too, so the prompts go back to the operator at once. `isTurnComing`:
// called from a turn end, where a turn may be about to start (see tell).
async function failed($: EngineInterface, why: string, held: PendingHandoff, { isRefusal = false, isTurnComing = false } = {}) {
  if (TOO_LONG.test(why)) {
    await clearRetry($)
    void handBack($, `${why}; no compaction can bring this context under the window`, held, { hasCompacted: false, isFilling: false, instead: CLEAR })
    return
  }
  if (held.by === 'claude' && !(await isOn($))) {
    await clearRetry($)
    log($, `handoff failed: ${why}. Auto-handoff is off, so Claude's own handoff is not retried.`)
    return
  }
  // a retry would start turns with the operator away; the conversation
  // stays as it is.
  if (held.isIdle) {
    await clearRetry($)
    log($, `the idle handoff failed: ${why}. Nothing was compacted; with the operator away, it is not retried.`)
    return
  }
  const count = await countFailure($)
  const { value: before } = await $.state.get(retry)
  const stop =
    count >= FAILURE_LIMIT
      ? `${count} failures in a row`
      : isRefusal && before?.wasRefusal
        ? 'a second safety refusal in a row'
        : null
  if (stop !== null) {
    await stopRetrying($, why, held, stop, { isTurnComing })
    return
  }
  const delay = retryDelay(count)
  // a clear-shaped handoff that compacted instead is tried as a clear again:
  // what stopped the clear may be over.
  const tail = `${held.shape === 'clear' ? 'Keep the shape: clear. ' : ''}(Failure ${count} of at most ${FAILURE_LIMIT} in a row.)`
  const text = isRefusal
    ? `The handoff failed: ${why}. Nothing was compacted. Rewrite both prompts in plain, descriptive wording, ` +
      `then call the handoff tool with them and end your turn. A second refusal in a row stops the retries. ${tail}`
    : `The handoff failed: ${why}. Nothing was compacted. Try the handoff again: call the handoff tool ` +
      `with your two prompts, then end your turn. ${tail}`
  const now = await $.clock.now()
  const record: PendingRetry = {
    held,
    text,
    due: delay === 0 ? null : now + delay,
    turnId: null,
    wasRefusal: isRefusal,
  }
  await $.state.set(retry, record)
  log(
    $,
    `handoff failed: ${why}. Nothing was compacted; Claude is told to try again ` +
      `${delay === 0 ? 'now' : `in ${duration(delay)}`} (${count} of ${FAILURE_LIMIT}).`,
  )
  if (delay === 0) await deliverRetry($, record, { isTurnComing })
  else armRetry($, record, now)
}

// at the limit, claude is told to stop retrying and keep working, and the
// prompts go back to the operator, in the box only if that message does not
// enter. an idle handoff stops as its failure does (failed): that message
// would start a turn with the operator away. `isTurnComing`: a turn may be
// about to start (see tell).
async function stopRetrying($: EngineInterface, why: string, held: PendingHandoff, stop: string, { isTurnComing = false } = {}) {
  await clearRetry($)
  if (held.isIdle) {
    log($, `the idle handoff failed: ${why} (${stop}). Nothing was compacted; an idle handoff is not retried, and Claude is not told.`)
    return
  }
  void handBack($, `${why} (${stop})`, held, { hasCompacted: false, isFilling: false })
  await tell(
    $,
    `The handoff failed: ${why}. Nothing was compacted. That makes ${stop}, so stop retrying: keep working ` +
      'without the handoff, and leave the operator a note saying what blocks it.',
    'the message to stop retrying',
    { held, hasCompacted: false },
    { isTurnComing },
  )
}

// the retry message, when it comes due. with no main turn running or about
// to start, it is submitted and enters as a turn of its own. while one runs,
// it is not: a prompt submitted then waits in the engine's queue for a real
// turn end, under /goal often the next arming turn's, and enters ahead of
// that crossing's compaction; and one a timer raised skips this mod's prompt
// hook, so a retry settled meanwhile could not be dropped. it rides
// on that turn's next main-thread tool result instead (retryNote), or comes
// due again after that turn's end (retryAtTurnEnd). while a turn may be
// about to start (a prompt on its way, `entering`, or a turn end,
// `isTurnComing`: see tell), the retry comes due again a few seconds later:
// that turn then runs, or none does, and the retry timer sends it.
async function deliverRetry($: EngineInterface, record: PendingRetry, { isTurnComing = false } = {}) {
  const { value: running } = await $.state.get(turn)
  if (running == null && entering === 0 && !isTurnComing) {
    submitRetry($, record)
    return
  }
  const { value: asked, version } = await $.state.get(retry)
  if (!asked || asked.text !== record.text) return
  if (running != null) {
    await $.state.set(retry, { ...asked, due: null, isDueNow: true }, { ifVersion: version })
    return
  }
  const now = await $.clock.now()
  const later = { ...asked, due: now + HOLD_WAIT }
  if ((await $.state.set(retry, later, { ifVersion: version })).isSet) armRetry($, later, now)
}

// a retry that came due while this main turn ran, on its first tool result
// since: the turn becomes the retry's own turn (as the message's would have).
async function retryNote($: EngineInterface): Promise<string | null> {
  const { value: asked, version } = await $.state.get(retry)
  if (!asked?.isDueNow) return null
  const { value: current } = await $.state.get(turn)
  if (current == null) return null
  if (!(await $.state.set(retry, { ...asked, isDueNow: false, turnId: current }, { ifVersion: version })).isSet) return null
  return `auto-handoff: ${asked.text}`
}

// a retry that came due while the turn that just ended ran, which made no
// tool call since: it comes due again a few seconds after this turn end.
async function retryAtTurnEnd($: EngineInterface, asked: PendingRetry, version: number) {
  const sent = { ...asked, isDueNow: false }
  if (!(await $.state.set(retry, sent, { ifVersion: version })).isSet) return
  await deliverRetry($, sent, { isTurnComing: true })
}

// sends the retry message. one that does not enter hands the prompts back,
// unless the retry was settled meanwhile.
function submitRetry($: EngineInterface, record: PendingRetry) {
  send($, record.text, 'the retry message', async () => {
    const { value: asked } = await $.state.get(retry)
    if (!asked || asked.text !== record.text) return
    await clearRetry($)
    await handBack($, 'the retry message did not enter', record.held, { hasCompacted: false, isFilling: true })
  })
}

// the retry timer. a reload drops it with the old module, so the due time
// lives in session state and session.start arms it again.
function armRetry($: EngineInterface, record: PendingRetry, now: number) {
  retryTimer?.cancel()
  retryTimer = $.clock.after(Math.max(0, (record.due ?? now) - now), () => void fireRetry($, record.text))
}

async function fireRetry($: EngineInterface, text: string) {
  retryTimer = null
  const { value: asked, version } = await $.state.get(retry)
  // settled meanwhile: a crossing, Esc, off, the session's end, a newer failure.
  if (!asked || asked.text !== text || asked.due === null) return
  const sent = { ...asked, due: null }
  if ((await $.state.set(retry, sent, { ifVersion: version })).isSet) await deliverRetry($, sent)
}

// the retry's own turn ended without calling the handoff tool. Esc
// stops the retries; anything else counts as a failure.
async function retryTurnEnded($: EngineInterface, asked: PendingRetry, ending: string) {
  if (ending === 'aborted') {
    await clearRetry($)
    void handBack($, 'the operator interrupted the retry', asked.held, { hasCompacted: false, isFilling: true })
    return
  }
  const why =
    ending === 'refusal'
      ? 'the retry turn ended in a safety refusal'
      : `the retry turn ended without calling the handoff tool${ending === 'answer' ? '' : ` (as ${ending})`}`
  await failed($, why, asked.held, { isRefusal: ending === 'refusal', isTurnComing: true })
}

// -- the continuation: its carry and its resends --

// `instead`: why a clear-shaped handoff compacted instead. claude's own
// continuation still says clear, so the header says so.
function header(names: string[], instead: string | undefined): string {
  return [
    HEADER_START,
    ...(instead === undefined ? [] : [`It was armed as a clear, and the mod compacted instead: ${instead}.`]),
    ...(names.length > 0
      ? [`At the handoff, ${subagents(names, 'was')} ${names.length === 1 ? 'Its' : 'Their'} results may arrive in this context.`]
      : []),
    HEADER_END,
  ].join(' ')
}

// a spare copy of the mod's own continuation: one that other input already
// carried, or one from an earlier crossing. its drop is a backstop, and
// the reason, which the operator sees after Claude Code's "Prompt dropped by a
// hook:", reads as routine; the mod logs no line of its own.
const SPARE = 'auto-handoff removed a spare copy of the continuation; the continuation was delivered once, as intended'

// the continuation, as a text block added to the row of the input that
// started the first turn after the crossing. the lead tells claude to act on
// it: live, a lead that only said where the prompt came from was read as
// background, and Haiku answered the notification alone (a live run;
// with this lead, as context, 4 of 4 acted).
function carried(text: string): string {
  return (
    'The auto-handoff plugin: this input started the first turn after the handoff, ahead of your continuation prompt, ' +
    'so the prompt comes with it, here. It will not arrive on its own. Act on it in this turn, as you would if it had ' +
    `started the turn.\n\n${text}`
  )
}

// the doors of a row that starts a turn, or is folded into a running one: a
// prompt (a task's notification too), a prompt command's record, a delivery.
// a local command's record by door command is a system row, and a plugin
// command's context a note: no turn starts from either (a probe).
const CARRIERS = ['prompt', 'command', 'delivery'] as const

// a row's text holds `text`: the mod's own continuation, as it enters.
function holds(content: ApiContentBlock[], text: string): boolean {
  return content.some(block => typeof block.text === 'string' && block.text.includes(text))
}

// the crossing's compaction is done, so a turn that starts now is the first
// after it. the rest of the record stays as it is.
async function markCompacted($: EngineInterface) {
  const { value: due, version } = await $.state.get(owed)
  if (due && !due.isCompacted) await $.state.set(owed, { ...due, isCompacted: true }, { ifVersion: version })
}

// the continuation `text` is still owed: no other input carried it, and no
// later crossing or the session's end replaced it.
async function stillOwed($: EngineInterface, text: string): Promise<boolean> {
  const { value: due } = await $.state.get(owed)
  // a row's claim may yet fail to be stored: the resend that stops here is
  // noted for that case (unclaim).
  if (due?.text === text && due.isGiven) leftToRow = text
  return due?.text === text && !due.isGiven
}

// other input's row carried the continuation to the first turn, and the row
// is stored: the crossing is done, and the queued copy is dropped when it
// comes.
async function give($: EngineInterface, door: string, origin: string) {
  await $.state.set(failures, null)
  log($, `the continuation came with the first input after the handoff (door ${door}, from ${origin}).`)
}

// the row that claimed the continuation `due` was not stored (its store
// rejected). the claim is undone, so the next input's row carries it,
// unless the mod's own send gets there first. a reader may have acted on
// the claim meanwhile: the mod's prompt hook dropped the queued copy as a
// spare and ended the record, the session ended, or the crossing's check or
// a resend stood down (leftToRow). then no one is on the way to send it, so
// it is handed back in the transcript, as
// the other lost continuations are. a later crossing's record replaced it:
// that one is owed instead. only the engine's own store can reject here: a
// hook beneath that fails is skipped and the row is kept (the engine's
// declarations; in the test kit, a hook beneath that throws, refuses the
// row, rewrites a pinned field or ends the session left the store
// resolving), so no unit test reaches this path, and no live run has.
async function unclaim($: EngineInterface, due: OwedContinuation, why: string) {
  const { value: now, version } = await $.state.get(owed)
  const isUndone =
    now?.text === due.text && now.isGiven && (await $.state.set(owed, { ...now, isGiven: false }, { ifVersion: version })).isSet
  const isLeft = leftToRow === due.text
  leftToRow = null
  if (isUndone && !isLeft) {
    log($, `${why}; the continuation is owed again: the next input carries it, unless the mod's own send gets there first.`)
    return
  }
  if (now != null && now.text !== due.text) {
    log($, `${why}; a later handoff's continuation is owed instead.`)
    return
  }
  log(
    $,
    isUndone
      ? `${why}; the continuation is owed again, and the next input carries it. Nothing sends it before that, so it is here.`
      : `${why}; the continuation was let go meanwhile, so it is here.`,
  )
  showOwed($, due)
}

// an owed continuation that will not reach claude, in the transcript: the
// prompt, and the safety copy that holds it when there is one.
function showOwed($: EngineInterface, due: OwedContinuation) {
  logPrompt($, 'continuation prompt', due.text)
  if (due.copy) log($, `Both prompts are also in ${due.copy}.`)
}

// sends the continuation. one that does not enter is sent again, spaced as
// retries are, under the same limit. the count rides along and is never
// read back from state mid-way, where one dispatch reads one moment. one
// that enters ends the failure count.
function sendContinuation($: EngineInterface, held: PendingHandoff, text: string, count: number) {
  void $.prompt
    .submit({ text })
    .then(
      async sent => {
        if (sent.drop === undefined) await $.state.set(failures, null)
        else await resend($, held, text, count + 1, `the continuation was refused: ${sent.drop}`)
      },
      error => resend($, held, text, count + 1, `the continuation failed: ${reason(error)}`),
    )
    .catch(error => log($, `the handoff could not finish the crossing: ${reason(error)}`))
}

// at the limit, claude is told to carry on from the summary, and the box
// gets the continuation only if that message does not enter either. a
// resend, at once or after a wait, is raised after the turn-end hook has
// returned, so the engine skips this mod's own prompt hook for it. it is not
// sent while a prompt is on its way (sendAgain); if a row carries the
// continuation while the resend waits in the queue, that copy enters too (a
// declared limit).
async function resend($: EngineInterface, held: PendingHandoff, text: string, count: number, why: string) {
  // other input carried it meanwhile (its queued copy was dropped, or will
  // be), or a later crossing or the session's end replaced it: nothing more
  // to send.
  if (!(await stillOwed($, text))) return
  await $.state.set(failures, count)
  if (count >= FAILURE_LIMIT) {
    await $.state.set(owed, null)
    await handBack($, `${why} (${count} failures in a row)`, held, { hasCompacted: true, isFilling: false })
    // after a clear, no summary holds the work: claude waits for the operator.
    await tell(
      $,
      text.startsWith(CLEARED_START)
        ? `Your continuation prompt could not be delivered after the clear (${count} failures in a row). ` +
            'The operator has it in the transcript. Tell the operator in your next message, and wait for the operator.'
        : `Your continuation prompt could not be delivered after the compaction (${count} failures in a row). ` +
            'The operator has it in the transcript. Carry on with the work from the summary, and tell the operator ' +
            'in your next message.',
      'the message after the lost continuation',
      { held, hasCompacted: true },
    )
    return
  }
  const delay = retryDelay(count)
  log($, `${why}; sending it again ${delay === 0 ? 'now' : `in ${duration(delay)}`} (${count} of ${FAILURE_LIMIT}).`)
  if (delay === 0) {
    sendAgain($, held, text, count)
    return
  }
  await $.state.set(resendWait, { held, text, count, due: (await $.clock.now()) + delay })
  resendTimer?.cancel()
  resendTimer = $.clock.after(delay, () => {
    resendTimer = null
    void resendIfOwed($, held, text, count)
  })
}

// a resend that came due: other input may have carried the continuation
// during the wait. a resend, at once or from a timer, skips this mod's own
// prompt hook, so the check is made here, and again by resend before a
// later try.
async function resendIfOwed($: EngineInterface, held: PendingHandoff, text: string, count: number) {
  const { value: kept, version } = await $.state.get(resendWait)
  if (kept?.text === text) await $.state.set(resendWait, null, { ifVersion: version })
  if (await stillOwed($, text)) sendAgain($, held, text, count)
}

// the session start after a reload of the mod, which dropped its timers and
// module variables while the session's state stayed: each wait the state
// still holds is armed again. at a process's start the state holds none.
async function afterReload($: EngineInterface) {
  const now = await $.clock.now()
  const { value: wait } = await $.state.get(resendWait)
  if (wait) armResend($, wait, now)
  // the hold timer: a handoff held over for a turn that has not started.
  const { value: armed } = await $.state.get(pending)
  if (armed?.isHeldOver && armed.turnId === null) {
    holdTimer?.cancel()
    holdTimer = $.clock.after(HOLD_WAIT, () => {
      void crossIfIdle($)
    })
  }
  const { value: held } = await $.state.get(message)
  if (held) waitForTurn($, held.text)
  // a clear crossing: the clear may still come, or the wait end.
  const { value: crossed } = await $.state.get(clearWait)
  if (crossed && clearing === null) restoreClear($, crossed, now)
  // the prompt hook that would have seen whether the input on its way
  // entered went with the old module. if it entered, its row carried the
  // continuation, and the resend finds nothing owed; if not, the
  // continuation goes on its own a hold's wait later. a prompt the hooks
  // beneath hold longer than that, and that then enters, gets a second copy.
  const { value: carried } = await $.state.get(carrying)
  if (carried && waiting === null) {
    await $.state.set(carrying, null)
    const { value: count } = await $.state.get(failures)
    const due = { ...carried, count: count ?? 0, due: now + HOLD_WAIT }
    await $.state.set(resendWait, due)
    armResend($, due, now)
  }
}

// a clear crossing a reload of the mod lost, back from the session's state:
// its /clear may still come, or its wait end.
function restoreClear($: EngineInterface, crossed: ClearWait, now: number) {
  const crossing = crossed.crossing
  clearing = crossing
  clearTimer?.cancel()
  clearTimer = $.clock.after(Math.max(0, crossed.due - now), () => {
    clearTimer = null
    void clearRefused($, crossing, 'no clear followed the request')
  })
}

function armResend($: EngineInterface, wait: PendingResend, now: number) {
  resendTimer?.cancel()
  resendTimer = $.clock.after(Math.max(0, wait.due - now), () => {
    resendTimer = null
    void resendIfOwed($, wait.held, wait.text, wait.count)
  })
}

// the continuation left to input on its way, as the session's state keeps
// it for a reload: the module variable as it stands.
async function keepCarried($: EngineInterface) {
  const carried: CarriedContinuation | null = waiting
  await $.state.set(carrying, carried)
}

// a resend of the continuation. while a prompt is on its way, that prompt's
// row carries the continuation instead, as at the crossing, and settleWaiting
// sees it through: a copy sent now would skip this mod's prompt hook and
// enter after that prompt's turn as a second one.
function sendAgain($: EngineInterface, held: PendingHandoff, text: string, count: number) {
  if (entering > 0) {
    waiting = { held, text }
    log($, 'the input on its way carries the continuation.')
    void keepCarried($).catch(error => log($, `the continuation left to the input on its way could not be kept: ${reason(error)}`))
    return
  }
  sendContinuation($, held, text, count)
}

// the engine runs the SessionStart "compact" hooks inside a compaction of the
// main conversation, and drains its queue after them, while this mod's own
// turn-end hook may still be at work (measured live). so an owed
// continuation counts as compacted here, and the row of the input dequeued
// next carries it. if this work fails, the turn-end hook marks it later.
// a /clear goes on under a new session id, an in-session /resume under the
// id of the session it returns to, and an in-session /branch under the new
// branch's id; no session.start fires for any of them. the engine raises the
// SessionStart "clear", "resume" or "fork" hooks instead, and their input
// names that id. on a resume or a branch, $.session.id() still names the
// session that ended until the hooks are done (measured live),
// so the file takes the input's id. the status line shows its dot only when
// the context file for its session id exists, so that file is written here,
// not first at the next turn's end.
const markAtSessionStart: Hook<'classic.SessionStart'> = async ($, e, next) => {
  const result = await next(e)
  if (isInert || e.agent_id !== undefined) return result
  if (e.source === 'clear' || e.source === 'resume' || e.source === 'fork') {
    await writeReading($, e.session_id)
    // a clear crossing's start; an operator's own /clear owes nothing.
    const due = e.source === 'clear' ? clearing : null
    clearing = null
    return due === null ? result : afterClear($, due, result)
  }
  if (e.source !== 'compact') return result
  try {
    await markCompacted($)
  } catch (error) {
    log($, `the compaction's SessionStart check failed: ${reason(error)}`)
  }
  return result
}

// the row of the input that comes first after the crossing's compaction
// carries the continuation, whatever input it is: a typed prompt, a task's
// notification, a prompt command. the row is the input as the model
// reads it, so the continuation is part of the prompt the first turn
// starts with: live, a rewrite here reaches that turn's first request, a
// notification's row included, and a prompt's row is
// stored before its turn starts (probes). the engine stores the
// row of input queued during the compaction when it dequeues it, after the
// SessionStart mark. the mod's own continuation, starting its turn itself,
// carries nothing more. the matcher keeps every other row out of this hook,
// the mod's own log lines included: a hook on those runs between the mod's
// own calls, and held back the submit that follows a log line until after
// the hook that made it had returned (a probe). the row claims the
// continuation before it is changed: of two rows whose hooks run at once,
// the one that wins the compare-and-set carries it, and the other is stored
// as it came. a row whose store rejects gives the claim back (unclaim).
const carryOnRow: MatchedHook<'session.append', { door: typeof CARRIERS; message: { type: 'user' } }> = async ($, e, next) => {
  if (e.agentId !== undefined) return next(e)
  const { value: due, version } = await $.state.get(owed)
  if (!due || !due.isCompacted || due.isGiven || holds(e.message.content, due.text)) return next(e)
  // the claim: a compare-and-set on the record as read, so a row that read
  // it before another row's claim settled loses, and passes as it came.
  if (!(await $.state.set(owed, { ...due, isGiven: true }, { ifVersion: version })).isSet) return next(e)
  let result
  try {
    result = await next({
      ...e,
      message: { ...e.message, content: [...e.message.content, { type: 'text' as const, text: carried(due.text) }] },
    })
  } catch (error) {
    await unclaim($, due, `the input that was to carry the continuation (door ${e.door}, from ${e.origin.kind}) was not stored: ${reason(error)}`)
    throw error
  }
  await give($, e.door, e.origin.kind)
  return result
}

// -- prompts on their way in --

// the mod's own retry message: one whose retry was settled meanwhile never
// enters. its turn is bound in turn.start, by its text, so the binding does
// not rest on this hook seeing the message. live, this hook sees no retry:
// every retry is sent from the retry timer (a turn end holds the first),
// and the engine skips a plugin's own hooks for a submit its timer
// raised (re-entry), so fireRetry's own check guards it.
const dropStaleRetry: Hook<'prompt.submit'> = async ($, e, next) => {
  if (e.origin.kind === 'plugin' && e.origin.name === 'auto-handoff' && RETRY_MARK.test(e.text)) {
    const { value: asked } = await $.state.get(retry)
    if (!asked || asked.text !== e.text) return { drop: 'auto-handoff removed a retry request that was no longer needed' }
  }
  return next(e)
}

// the mod's own idle request enters only while it waits for its turn. other
// input queued ahead of it that started a turn first (the operator back, a
// task's notification) ended the idle stretch (turn.start), and with it the
// request: a handoff then would compact a session that is not idle, and its
// continuation would start a turn of its own. this hook sees the request when
// the engine dequeues it, not when it is queued.
const dropStaleAsk: Hook<'prompt.submit'> = async ($, e, next) => {
  if (e.origin.kind === 'plugin' && e.origin.name === 'auto-handoff' && e.text.includes(IDLE_ASK)) {
    const { value: asked } = await $.state.get(idle)
    if (asked == null || asked.turnId !== null) return { drop: 'auto-handoff removed its idle request: other input came first' }
  }
  return dropStaleRetry($, e, next)
}

// a prompt of the main conversation as the mod passes it on: the gauge line
// rides on it, and a stale idle request or retry message is dropped
// (dropStaleAsk, dropStaleRetry). once
// other input's row carried the continuation, its queued copy is dropped:
// this hook sees the mod's own continuation when it is dequeued, not
// when it is queued. input delivered into a running turn (a prompt typed over
// it, a task's notification, another session's message) makes that turn go
// on, so the watch does not count it as a turn end that failed to end.
const admit: Hook<'prompt.submit'> = async ($, e, next) => {
  if (isInert) return dropStaleRetry($, e, next)
  // read together: each round trip here, ahead of next, delays the entry.
  const [found, { value: due, version }] = await Promise.all([reading($), $.state.get(owed)])
  // the mod's own continuation enters only while it is owed and no row
  // carried it: a copy other input carried, and one from an earlier
  // crossing that waited in the queue past the next, are spares.
  const isContinuation =
    e.origin.kind === 'plugin' && e.origin.name === 'auto-handoff' && (e.text.startsWith(HEADER_START) || e.text.startsWith(CLEARED_START))
  const isOwn = isContinuation && due != null && e.text === due.text
  if (isContinuation && (!isOwn || due.isGiven)) {
    if (isOwn) await $.state.set(owed, null, { ifVersion: version })
    return { drop: SPARE }
  }
  const result = await dropStaleAsk($, { ...e, context: [...(e.context ?? []), gaugeLine(found)] }, next)
  if (result.drop !== undefined) return result
  // the continuation entered, so nothing is owed.
  if (isOwn) await $.state.set(owed, null, { ifVersion: version })
  if (e.turnId === undefined) return result
  typedOver = e.turnId
  const { value: held, version: heldVersion } = await $.state.get(watch)
  if (held && held.turnId === e.turnId) await $.state.set(watch, { ...held, isInterjected: true }, { ifVersion: heldVersion })
  return result
}

// a prompt that was on its way at a crossing's turn end is through the hooks
// beneath the mod. one that entered carried the continuation in its row. when
// the last one on its way did not enter (a hook beneath refused it), the
// continuation goes on its own. the engine refuses a submit from a prompt
// hook (it would wait on the turn the hook holds), so it goes from a timer,
// as a resend does: that skips the mod's prompt hook, and turn.start ends
// what is owed.
async function settleWaiting($: EngineInterface, isEntered: boolean) {
  if (waiting === null) return
  if (isEntered) {
    waiting = null
    return
  }
  if (entering > 0) return
  const { held, text } = waiting
  waiting = null
  log($, 'the input that came in first did not enter, so the continuation goes on its own.')
  const { value: count } = await $.state.get(failures)
  await $.state.set(resendWait, { held, text, count: count ?? 0, due: await $.clock.now() })
  resendTimer?.cancel()
  resendTimer = $.clock.after(0, () => {
    resendTimer = null
    void resendIfOwed($, held, text, count ?? 0)
  })
}

// each prompt of the main conversation passes admit. a prompt that starts
// a turn counts as on its way (entering) from here until the hooks beneath
// are through, so a crossing's turn end leaves the continuation to its row,
// and no message for claude goes ahead of its turn; settleWaiting
// sees the continuation through.
const promptEntering: Hook<'prompt.submit'> = async ($, e, next) => {
  // first, before any call: a turn end reads it (entering).
  const isEntering = !isInert && e.turnId === undefined
  if (!isEntering) return admit($, e, next)
  entering += 1
  let result
  try {
    result = await admit($, e, next)
  } finally {
    entering -= 1
  }
  // before the hook returns, so before the turn this prompt starts begins.
  lastMoved = await $.clock.now()
  const carried = waiting
  await settleWaiting($, result.drop === undefined)
  if (waiting !== carried) await keepCarried($)
  return result
}

// -- the crossing and the hold-over --

// the crossing: compacts with the retention hint, then sends the
// continuation unless other input's row carried it. it runs at the end of the
// turn that armed it (`signal`: that turn's, so Esc stops it), or from the
// hold timer when a turn that won the turn end never came (no signal: no turn
// runs). `after` leads the failure's reason.
async function cross($: EngineInterface, held: PendingHandoff, after: string, signal?: { aborted: boolean }) {
  const isAborted = () => signal?.aborted === true
  // a clear-shaped handoff gets here only when the mod compacts it instead,
  // and its caller set held.compactingInstead: from here on, a hand-back
  // offers /compact, its retry's too, and the header says why.
  waiting = null
  leftToRow = null
  await keepCarried($)
  // read before compacting; any of them may answer into the new context.
  const names = await runningAgents($)
  // Esc, or another plugin ending the turn first, before the compaction began.
  if (isAborted()) {
    await clearRetry($)
    void handBack($, INTERRUPTED, held, { hasCompacted: false, isFilling: true })
    return
  }
  // the context this crossing ends, for its record.
  const ended = await ending($)
  // the continuation is owed from here: the row of other input that comes
  // first after the compaction carries it.
  const text = `${header(names, held.compactingInstead)}\n\n${held.continuationPrompt}`
  await $.state.set(owed, { text, isCompacted: false, isGiven: false, copy: held.copy })
  // always, even after an automatic compaction in this turn: that one kept
  // the turn's last tool results whole, which may still not fit.
  let outcome
  const giveBack = await compacting($)
  try {
    outcome = await $.session.compact({ instructions: [NOT_FOR_YOU, held.retentionHint].filter(Boolean).join('\n\n') })
  } catch (error) {
    await giveBack()
    await $.state.set(owed, null)
    if (isAborted() || isCanceled(error)) {
      await clearRetry($)
      void handBack($, INTERRUPTED, held, { hasCompacted: false, isFilling: true })
    } else if (isInFlight(error)) await holdOver($, held, `${after}compaction failed: ${reason(error)}`)
    else await failed($, `${after}compaction failed: ${reason(error)}`, held, { isTurnComing: signal !== undefined })
    return
  }
  if (outcome.skip !== undefined) {
    await giveBack()
    await $.state.set(owed, null)
    if (isAborted()) {
      await clearRetry($)
      void handBack($, INTERRUPTED, held, { hasCompacted: false, isFilling: true })
    } else if (isInFlight(outcome.skip)) await holdOver($, held, `${after}compaction was skipped: ${outcome.skip}`)
    else await failed($, `${after}compaction was skipped: ${outcome.skip}`, held, { isTurnComing: signal !== undefined })
    return
  }
  // the SessionStart hook marks it inside the compaction; this covers one
  // where that hook did not run, or its check failed.
  await markCompacted($)
  await compacted($)
  // usage is absent when core reused a summary computed ahead of time,
  // which the retention hint could not have shaped.
  const { tokensBefore, tokensAfter, usage } = outcome
  await keepRecord($, recordOf(ended, await $.clock.now(), 'compact', tokensBefore, usage, held.isIdle === true, held.by === 'operator'))
  const size = tokensBefore !== undefined && tokensAfter !== undefined ? ` ${tokensBefore} → ${tokensAfter} tokens` : ''
  const reused = usage === undefined ? ' No summary request was recorded: the summary may predate the retention hint.' : ''
  await clearRetry($)
  holdTimer?.cancel()
  holdTimer = null
  // Esc during the compaction: the operator stopped it. never send on.
  if (isAborted()) {
    await $.state.set(owed, null)
    void handBack($, INTERRUPTED, held, { hasCompacted: true, isFilling: true })
    return
  }
  // the engine drains its queue as the compaction ends, before this hook
  // goes on, so the row of input queued at the crossing may have carried
  // the continuation already (in every live run): then nothing is
  // sent, and no queued copy waits to be dropped.
  const { value: due } = await $.state.get(owed)
  if (due?.text === text && due.isGiven) {
    leftToRow = text
    log($, `compacted${size}; the continuation already went with other input, so it is not sent.${reused}`)
    return
  }
  // an idle handoff's continuation is not sent: a turn of its own would
  // start with the operator away. the row of the next input carries it.
  if (held.isIdle) {
    log($, `compacted${size}; the continuation waits for the next input.${reused}`)
    return
  }
  // input the engine dequeued as the compaction ended is still passing the
  // hooks beneath the mod (slow settings hooks: 0.4 s and more, in a
  // probe), so its row, which carries the continuation, comes after this
  // check. a copy sent now would wait in the queue and be dropped.
  if (entering > 0) {
    waiting = { held, text }
    log($, `compacted${size}; the input that came in first carries the continuation.${reused}`)
    await keepCarried($)
    return
  }
  log($, `compacted${size}; sending the continuation.${reused}`)
  const { value: count } = await $.state.get(failures)
  sendContinuation($, held, text, count ?? 0)
  // the engine takes this mod's calls in order, and counts a submit as this
  // hook's only if it takes the call before the hook returns. one it takes
  // later counts as raised by the mod's own code, like a timer's, and the
  // engine then skips this mod's prompt hook for it: the queued copy could
  // not be dropped, and the gauge line would be missing (seen in a
  // live run). one more call holds the hook until the submit is taken
  // (a probe: 11 of 12 skipped without it, 0 of 12 with it).
  await $.clock.now()
}

// input queued as the arming turn ended started a turn first, so the
// compaction could not run. that input is real input claude should
// see, so it is not held back. the handoff waits for the end of the turn
// that won, as an arm in that turn, with no retry message: a message
// submitted while a turn runs waits in the queue and breaks the next try.
// that turn's first tool result tells claude (heldNote). if no turn starts
// (the input was dropped on its way), the hold timer crosses once no turn
// runs. each such turn end counts as a failure, a re-arm in between too, so
// ten in a row stop it, as ten failures do; `why` is the engine's word, for
// that hand-back.
async function holdOver($: EngineInterface, held: PendingHandoff, why: string) {
  const count = await countFailure($)
  if (count >= FAILURE_LIMIT) {
    await stopRetrying($, why, held, `${count} failures in a row`, { isTurnComing: true })
    return
  }
  await clearRetry($)
  // held for the turn that won: turn.start binds it to a turn that starts
  // from here, and a turn that started already is bound below. the reads come
  // after the write, which moves this dispatch's reads on, so a turn.start in
  // between is seen one way or the other.
  await $.state.set(pending, { ...held, turnId: null, isHeldOver: true, isNoted: false })
  const { value: running } = await $.state.get(turn)
  const { value: armed, version } = await $.state.get(pending)
  if (running != null && armed?.isHeldOver && armed.turnId === null) {
    await $.state.set(pending, { ...armed, turnId: running }, { ifVersion: version })
  }
  log(
    $,
    'input that came in as the turn ended started a turn first, so the handoff crosses at the end of that turn ' +
      `(${count} of ${FAILURE_LIMIT}).`,
  )
  holdTimer?.cancel()
  holdTimer = $.clock.after(HOLD_WAIT, () => void crossIfIdle($))
}

// the hold timer: the turn that won never started (turn.start binds the
// held handoff to a turn that does). the continuation it sends, raised from
// a timer, skips this mod's prompt hook, as a resend does; turn.start ends
// what is owed.
async function crossIfIdle($: EngineInterface) {
  holdTimer = null
  // a handoff bound to the turn that won waits for that turn's end.
  const { value: held, version } = await $.state.get(pending)
  if (!held?.isHeldOver || held.turnId !== null) return
  if (!(await $.state.set(pending, null, { ifVersion: version })).isSet) return
  if (held.by === 'claude' && !(await isOn($))) {
    await cancelOwn($, held)
    return
  }
  await cross($, held, '')
}

// claude's own handoff, found off as it would cross: auto-handoff was
// turned off since the arm, in another session of the project too. claude
// ended its turn for the handoff, so it is told the handoff is off; after an
// idle handoff it is not: that message would start a turn with the operator
// away. `isTurnComing`: called from a turn end (see tell).
async function cancelOwn($: EngineInterface, held: PendingHandoff, { isTurnComing = false } = {}) {
  if (held.isIdle) {
    log($, 'cancelled the idle handoff: auto-handoff is off. Nothing was compacted; with the operator away, Claude is not told.')
    return
  }
  log($, "cancelled Claude's own handoff: auto-handoff is off.")
  await tell($, CANCELLED, 'the message that the handoff was cancelled', null, { isTurnComing })
}

// the note for the turn that won a turn end, on its first main-thread tool
// result: the handoff waits for its end.
async function heldNote($: EngineInterface): Promise<string | null> {
  const armed = await armedNow($)
  if (armed === null || !armed.isHeldOver || armed.isNoted) return null
  const { value: held, version } = await $.state.get(pending)
  if (!held || held.turnId !== armed.turnId) return null
  if (!(await $.state.set(pending, { ...held, isNoted: true }, { ifVersion: version })).isSet) return null
  return HELD
}

// -- the clear --

// the goal record shapes the mod knows, by their sorted keys (the local
// transcripts held 824 records, every one in one of the first four): a goal
// set, or set again after a compaction (met false, sentinel); a check that
// found it not met (met false, reason); achieved (met true, with the run's
// figures); cleared, by /goal clear or by an error the operator must fix
// (met true, sentinel); judged impossible (met false, failed, with the run's
// figures), which also ends the goal. a resume that restores a goal writes
// no record (seen in a probe on Claude Code 2.1.296).
const GOAL_SHAPES: ReadonlySet<string> = new Set([
  'condition met sentinel type',
  'condition met reason type',
  'condition durationMs iterations met reason tokens type',
  'condition durationMs failed iterations met reason tokens type',
])

// the goal a transcript's latest goal record says: live (not met, and not
// judged impossible) with its condition, or none; undefined for a row the mod
// cannot read as one of the shapes it knows.
function goalRecord(line: string): { condition: string; isLive: boolean } | undefined {
  let row: unknown
  try {
    row = JSON.parse(line)
  } catch {
    return undefined
  }
  if (typeof row !== 'object' || row === null) return undefined
  const attachment = (row as Record<string, unknown>).attachment
  if (typeof attachment !== 'object' || attachment === null) return undefined
  const held = attachment as Record<string, unknown>
  if (held.type !== 'goal_status' || typeof held.met !== 'boolean' || typeof held.condition !== 'string') return undefined
  if (held.sentinel !== undefined && held.sentinel !== true) return undefined
  if (!GOAL_SHAPES.has(Object.keys(held).sort().join(' '))) return undefined
  return { condition: held.condition, isLive: !held.met && held.failed !== true }
}

// the /goal to set again after a clear: the condition of the transcript's
// latest goal record while that record says the goal is live; null when it is
// met, cleared or judged impossible, or there is none. the goal's state
// is unknown, so the handoff compacts, when the transcript cannot be read,
// its latest record has a shape the mod does not know, a /goal's check at
// this turn end names another condition, or a live goal did not block a
// turn end it checked.
async function goalAtTurnEnd($: EngineInterface, seen: TurnEndSeen): Promise<{ why: string } | { goal: string | null }> {
  let found
  try {
    found = await $.process.run(['/bin/sh', '-c', LAST_GOAL_RECORD, 'sh', GOAL_RECORD_ROW, seen.transcript, GOAL_TYPE])
  } catch (error) {
    return { why: `the transcript could not be read for the /goal's state: ${reason(error)}` }
  }
  const unknown = "the transcript's latest goal record has a shape the mod does not know"
  if (found.exitCode === 4) return { why: unknown }
  if (found.exitCode !== 0 || found.isStdoutTruncated) {
    return { why: `the transcript could not be read for the /goal's state (exit ${found.exitCode})` }
  }
  const line = found.stdout.trim()
  const record = line === '' ? null : goalRecord(line)
  if (record === undefined) return { why: unknown }
  const goal = record === null || !record.isLive ? null : record.condition
  if (seen.goal !== null && seen.goal !== goal) {
    return { why: "the /goal's check at this turn end does not match the transcript's latest goal record" }
  }
  // with no background work, a live goal checks at the turn end and blocks
  // it while not met. no block: the goal may have been met just now, before
  // its record reached the transcript.
  if (goal !== null && !seen.isBlocked && seen.tasks?.length === 0) {
    return { why: 'the /goal did not block this turn end, so it may have been met just now' }
  }
  return { goal }
}

// whether a clear-shaped handoff can clear at this turn end: the
// goal to set again after it, or why not, as a clause for the log line.
// `running`: the turn the mod held as running when this turn ended.
async function clearCheck(
  $: EngineInterface,
  turnId: string,
  ending: string,
  running: string | null | undefined,
): Promise<{ why: string } | { goal: string | null }> {
  if (ending !== 'answer') return { why: `the turn ended as ${ending}` }
  if (entering > 0 || (running != null && running !== turnId)) {
    return { why: 'input is on its way, and a clear would leave it in the old conversation' }
  }
  // the input came into the arming turn: nothing is on its way.
  if (typedOver === turnId) return { why: 'a prompt came into the arming turn, and a clear would wipe that exchange' }
  const seen = stopSeen
  if (seen === null) return { why: 'the mod saw no Stop input at this turn end' }
  if (seen.tasks === null || seen.crons === null) {
    return { why: 'the Stop input does not list the background work, so the mod cannot tell what a clear would end' }
  }
  const delegated = seen.tasks.filter(type => !KEPT_BY_CLEAR.has(type))
  if (delegated.length > 0) return { why: `background work a clear can end is running (${delegated.join(', ')})` }
  const names = await runningAgents($)
  if (names.length > 0) return { why: `${subagents(names, 'is')} A clear can end its work` }
  if (seen.mode === 'plan') return { why: 'the session is in plan mode, which a clear does not keep' }
  return goalAtTurnEnd($, seen)
}

function clearedHeader(goal: string | null): string {
  return [CLEARED_START, ...(goal === null ? [] : [CLEARED_GOAL]), CLEARED_END].join(' ')
}

// the crossing by a clear. the continuation and the goal wait in a module
// variable, which outlives the clear; the handoff's clear mark is
// written; then /clear is requested, not awaited, as the hook's last act:
// the session that requests it ends, at times before the hook's next line.
// a refused /clear compacts instead, as does one that has not
// ended the session after CLEAR_WAIT.
async function clearCross($: EngineInterface, held: PendingHandoff, goal: string | null) {
  const { value: known } = await $.state.get(floor)
  const record = recordOf(await ending($), await $.clock.now(), 'clear', undefined, undefined, held.isIdle === true, held.by === 'operator')
  const crossing: ClearCrossing = { held, text: `${clearedHeader(goal)}\n\n${held.continuationPrompt}`, goal, floor: known ?? null, record }
  await clearRetry($)
  holdTimer?.cancel()
  holdTimer = null
  await markCleared($)
  clearing = crossing
  await $.state.set(clearWait, { crossing, due: (await $.clock.now()) + CLEAR_WAIT })
  log($, `clearing; the continuation goes to the cleared conversation${goal === null ? '' : ', and the /goal is set again'}.`)
  clearTimer?.cancel()
  clearTimer = $.clock.after(CLEAR_WAIT, () => {
    clearTimer = null
    void clearRefused($, crossing, 'no clear followed the request')
  })
  $.command.run({ command: 'clear' }).then(
    () => undefined,
    error => void clearRefused($, crossing, `the /clear was refused: ${reason(error)}`),
  )
}

// the /clear did not happen: nothing was cleared, so the handoff compacts,
// from here, after the turn's end, as a held-over one does.
async function clearRefused($: EngineInterface, crossing: ClearCrossing, why: string) {
  if (clearing !== crossing) return
  clearing = null
  clearTimer?.cancel()
  clearTimer = null
  await $.state.set(clearWait, null)
  await markRefused($)
  log($, `compacting instead of clearing: ${why}.`)
  await cross($, { ...crossing.held, compactingInstead: why }, '')
}

// the engine queues the mod's /clear and runs it once the session is idle,
// through every hook but the one that asked for it, this one included, with
// the mod as its origin (measured live: on Claude Code 2.1.307 and 2.1.308,
// a command hook of the plugin saw the /clear it queued from its own
// turn-end hook; on 2.1.308 alone, one that answered without passing it on
// stopped it, the request settling with its text). a clear crossing waits
// for it; once the mod has compacted instead, the /clear would take away
// the conversation the continuation went to, and the cleared one would get
// nothing, so it stops here. the operator's /clear, and another plugin's,
// go on.
const lateClear: MatchedHook<'command.run', { command: 'clear' }> = async ($, e, next) => {
  if (e.origin.kind !== 'plugin' || e.origin.name !== 'auto-handoff' || clearing !== null) return next(e)
  // after a reload of the mod, this hook is live before the session start
  // puts the crossing back from the session's state: a clear that comes in
  // between, within the crossing's wait, is its own, so it is put back here
  // first. one that comes past the wait would race the fallback's timer,
  // due at once: it is stopped, and the session start puts the crossing
  // back with no time left, so the handoff compacts instead.
  const { value: crossed } = await $.state.get(clearWait)
  const now = await $.clock.now()
  if (crossed && crossed.due > now) {
    restoreClear($, crossed, now)
    return next(e)
  }
  const late = crossed ? PAST_WAIT_CLEAR : LATE_CLEAR
  log($, late)
  return { text: `auto-handoff: ${late}` }
}

// the /goal could not be set again after a clear: no turn would start, and
// the context says the goal is back. a message starts the turn, and says so.
async function goalNotSet($: EngineInterface, why: string) {
  log($, `the /goal could not be set again: ${why}`)
  try {
    await tell($, GOAL_NOT_SET, 'the message that the /goal is not set', null)
  } catch (error) {
    log($, `the message that the /goal is not set could not be sent: ${reason(error)}`)
  }
}

// the mark for the operator's own SessionStart hooks: the next SessionStart
// "clear" is a handoff's. every worktree of a repository shares the one file,
// so it names the session that clears and the root it runs in, and a hook
// takes the clear as a handoff's only when that root is its own. a failed
// write only costs that mark.
async function markCleared($: EngineInterface) {
  await writeMark($, 'at')
}

// a clear that did not happen leaves a mark with no `at`, so a hook that
// reads only `at` takes the next /clear as the operator's own. the engine's
// file api cannot delete, so the mark is overwritten instead. the session has
// not cleared, so its id is still the one that asked for the clear. every
// worktree shares the file, so only a mark that still names this session is
// overwritten: another session may have written its own since, or a hook
// read this one and removed it, and either is left as it is.
async function markRefused($: EngineInterface) {
  try {
    const root = await projectRoot($)
    const mark = JSON.parse(await $.fs.read(await statePath($, root, CLEARED_MARK))) as { sessionId?: unknown }
    if (mark.sessionId !== (await $.session.id())) return
  } catch {
    // no mark (a read of a missing file rejects), one that cannot be read or
    // parsed, or no id for this session: nothing shows the mark is this
    // session's, so it is left as it is.
    return
  }
  await writeMark($, 'refusedAt')
}

async function writeMark($: EngineInterface, time: 'at' | 'refusedAt') {
  try {
    const root = await projectRoot($)
    const mark = { [time]: await $.clock.now(), sessionId: await $.session.id(), root: await $.session.root() }
    await ensureFolder($, root)
    await $.fs.write(await statePath($, root, CLEARED_MARK), `${JSON.stringify(mark)}\n`)
  } catch (error) {
    if (error instanceof LinkRefusal) return
    log($, `could not write the handoff's clear mark in ${FOLDER}: ${reason(error)}`)
  }
}

// the continuation in strings the hooks docs' cap lets through whole.
function pieces(text: string): string[] {
  const chars = [...text]
  const out: string[] = []
  for (let at = 0; at < chars.length; at += CONTEXT_MAX) out.push(chars.slice(at, at + CONTEXT_MAX).join(''))
  return out
}

// the SessionStart "clear" of a clear crossing: the gauge's floor is armed
// again, the operator sees the continuation in the transcript, and the
// cleared conversation gets it. with no goal it goes as the first prompt,
// owed as after a compaction, so input that starts the first turn first
// carries it. a prompt submitted from this hook starts a turn whose
// turn.start the mod sees, so claude can hand off again in it (a probe
// while the clear was built). under a goal, the mod sets the goal again, and the
// continuation goes with the goal's first turn as context: requested here,
// the goal's turn runs first, ahead of any prompt (a probe); the context
// reaches the transcript as a hook_additional_context row (probes).
async function afterClear(
  $: EngineInterface,
  due: ClearCrossing,
  result: ClassicResultOf['classic.SessionStart'],
): Promise<ClassicResultOf['classic.SessionStart']> {
  try {
    await $.state.set(floor, {
      shown: due.floor?.measured ?? due.floor?.shown ?? null,
      measured: due.floor?.measured ?? null,
      isAwaiting: true,
    })
    // the cleared conversation's requests are the recovery. its line takes up
    // the project's calibrated figure at its first read, before its first
    // request: the clear reset the session's state.
    await keepRecord($, due.record)
    logPrompt($, due.goal === null ? 'cleared; the continuation prompt' : 'cleared; the /goal is set again; the continuation prompt', due.held.continuationPrompt)
    if (due.goal === null) {
      await $.state.set(owed, { text: due.text, isCompacted: true, isGiven: false, copy: due.held.copy })
      sendContinuation($, due.held, due.text, 0)
      // holds the hook until the engine takes the submit, as at a compaction.
      await $.clock.now()
      return result
    }
    // with the goal not set again, no turn would start: a prompt starts one.
    $.command.run({ command: 'goal', args: due.goal }).catch(error => void goalNotSet($, reason(error)))
    return { ...result, additionalContext: [...(result.additionalContext ?? []), ...pieces(due.text)] }
  } catch (error) {
    log($, `the cleared conversation's start could not finish the handoff: ${reason(error)}`)
    return result
  }
}

// -- the turn: its start, the notes on its tool results, its end --

const turnStarted: Hook<'turn.start'> = async ($, e, next) => {
  // a subagent's run is a turn of its own, and its start reaches this hook
  // inside the main turn (measured live, Claude Code 2.1.302, for a
  // background subagent and a foreground one): it is never the main turn,
  // and it takes nothing that waits for the next.
  if (e.agentId !== undefined) return next(e)
  stopSeen = null
  await $.state.set(turn, e.turnId)
  // a handoff held over for the turn that won a turn end (holdOver), whose
  // turn.start comes only now: this is that turn.
  const { value: armed, version: armedVersion } = await $.state.get(pending)
  if (armed?.isHeldOver && armed.turnId === null) {
    await $.state.set(pending, { ...armed, turnId: e.turnId }, { ifVersion: armedVersion })
  }
  const { value: held, version } = await $.state.get(grant)
  if (held && held.turnId === null) await $.state.set(grant, { ...held, turnId: e.turnId }, { ifVersion: version })
  // the turn the mod's retry message starts, known by the text it
  // proceeds with, and bound once. the text need only carry the message,
  // should the engine frame a plugin's prompt. the operator's permission
  // passes to this turn alone (operatorAsked).
  const { value: asked, version: askedVersion } = await $.state.get(retry)
  if (asked && asked.turnId === null && e.text.includes(asked.text)) {
    await $.state.set(retry, { ...asked, turnId: e.turnId }, { ifVersion: askedVersion })
  }
  // the continuation started its own turn unseen by the prompt hook (a
  // resend, at once or from a timer, skips it), so nothing is owed any
  // more. a record a row already carried is left alone: this turn's text
  // may be that row, and the prompt hook still reads the record to drop
  // the queued copy.
  const { value: due, version: dueVersion } = await $.state.get(owed)
  if (due && !due.isGiven && e.text.includes(due.text)) await $.state.set(owed, null, { ifVersion: dueVersion })
  // the turn the idle request starts, known by its text and bound once. any
  // other turn ends the idle stretch, so the next idle compaction asks again,
  // and a request still queued never enters (dropStaleAsk).
  const { value: idleAsked, version: idleVersion } = await $.state.get(idle)
  if (idleAsked && idleAsked.turnId === null && e.text.includes(IDLE_ASK)) {
    await $.state.set(idle, { turnId: e.turnId }, { ifVersion: idleVersion })
  } else if (idleAsked && idleAsked.turnId !== e.turnId) await $.state.set(idle, null, { ifVersion: idleVersion })
  return next(e)
}

// after a main-thread tool call, notes on its result: that the turn went on
// after a handoff was armed (goalNote), that a held handoff waits for this
// turn's end (heldNote), a retry or a message that came due while the turn
// ran (retryNote, messageNote), the version trip-wire's, once, and the
// context's, the first time it reaches 65%, and again at 70%. they inform;
// they never block.
const addNotes: Hook<'tool.call'> = async ($, e, next) => {
  const result = await next(e)
  if (isInert || e.agentId !== undefined || result.deny !== undefined) return result
  const notes = [
    await goalNote($),
    await heldNote($),
    await retryNote($),
    await messageNote($),
    await versionNote($),
    await reminder($),
  ].filter((note): note is string => note !== null)
  return notes.length === 0 ? result : { ...result, context: [...(result.context ?? []), ...notes] }
}

const turnEnded: Hook<'turn.complete'> = async ($, e, next) => {
  const result = await next(e)
  // a subagent's turn never moves the main session.
  if (isInert || e.agentId !== undefined) return result
  // a turn that started first (input the engine dequeued as this one ended)
  // keeps its id. the main loop moved: the clock is read with the turn, and
  // set before the turn is cleared.
  const [{ value: running, version: runningVersion }, now] = await Promise.all([$.state.get(turn), $.clock.now()])
  lastMoved = now
  if (running === e.turnId) await $.state.set(turn, null, { ifVersion: runningVersion })
  // only a turn that ended on a response takes a reading here. an
  // interrupt or an api error may come after a compaction in the turn,
  // and the turn's usage counts the responses before it too.
  if (e.usage !== undefined && (e.reason === 'answer' || e.reason === 'refusal')) await measure($)
  await writeReading($)
  await settleWatch($, e.turnId, e.reason)
  const { value: asked, version: askedVersion } = await $.state.get(retry)
  const { value: held, version } = await $.state.get(pending)
  // a message held for this turn, which made no tool call since. first, so
  // a message the lines below hold back waits for the next turn; a handoff
  // this turn armed makes it moot.
  await messageAtTurnEnd($, held != null && held.turnId === e.turnId)
  if (!held) {
    // the retry's own turn ended without calling the handoff tool.
    if (asked && asked.turnId === e.turnId) await retryTurnEnded($, asked, e.reason)
    // a retry came due in this turn, which made no tool call since.
    else if (asked?.isDueNow) await retryAtTurnEnd($, asked, askedVersion)
    return result
  }
  // consume the arm before crossing, so it runs at most once.
  const { isSet } = await $.state.set(pending, null, { ifVersion: version })
  if (!isSet) return result

  if (held.turnId !== e.turnId) {
    log($, `dropped a stale handoff: it was armed in turn ${held.turnId ?? '(unknown)'}, not in the turn that ended.`)
    // when the mod set the /goal's check aside for this handoff at this turn
    // end, the goal let the turn end, and no turn would start. the Stop input
    // names no turn, so only here is it known that the handoff will not
    // cross. the turn the mod held for it is over (the engine ended it under
    // another id), and claude's message starts the next: the goal checks
    // again at its end.
    const { value: watched } = await $.state.get(watch)
    if (watched?.turnId === held.turnId && watched.last === 'dropped') {
      if (running === held.turnId) await $.state.set(turn, null, { ifVersion: runningVersion })
      await tell($, DROPPED, 'the message that the handoff was dropped', null, { isTurnComing: true })
    }
    return result
  }
  if (held.by === 'claude' && !(await isOn($))) {
    await cancelOwn($, held, { isTurnComing: true })
    return result
  }
  // Esc: the operator stopped it, so it is never retried.
  if (e.reason === 'aborted') {
    await clearRetry($)
    void handBack($, 'the operator interrupted the turn', held, { hasCompacted: false, isFilling: true })
    return result
  }
  // a safety refusal asks for a rewrite. a turn that died on an error
  // is compacted anyway, which cures the context limit when a compaction
  // can (failed says what happens when none can).
  if (e.reason === 'refusal') {
    await failed($, 'the turn ended in a safety refusal', held, { isRefusal: true, isTurnComing: true })
    return result
  }
  // a clear held over for the turn that won compacts, as its first turn end
  // said: that turn's exchange with the operator stays in the next context.
  let crossing = held
  if (held.shape === 'clear' && !held.isHeldOver) {
    const can = await clearCheck($, e.turnId, e.reason, running)
    if ('goal' in can) {
      await clearCross($, held, can.goal)
      return result
    }
    log($, `compacting instead of clearing: ${can.why}.`)
    crossing = { ...held, compactingInstead: can.why }
  }
  await cross($, crossing, e.reason === 'error' ? 'the turn ended as error, and ' : '', next.signal)
  return result
}

// -- the session's start and end --

const sessionStarted: Hook<'session.start'> = async ($, e, next) => {
  isInert = !e.isInteractive
  if (isInert) return next(e)
  const { tool } = await $.tool.register({
    name: 'handoff',
    description: DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: {
        shape: {
          type: 'string',
          enum: ['clear', 'compact'],
          description:
            'clear: the next context starts empty but for the continuation prompt and what is on disk; ' +
            'for a seam where the work is durable. compact: a summary carries the conversation; for the ' +
            'middle of a task. Default compact. The shape the operator named wins.',
        },
        retention_hint: {
          type: 'string',
          minLength: 1,
          maxLength: HINT_MAX,
          description:
            'What the compaction summary must keep or stress: the task, decisions, state, ' +
            'and where the durable record lives. Not a request for the next turn. Plain prose; ' +
            'no leading /compact. Required for compact; with clear, used if the mod compacts instead.',
        },
        continuation_prompt: {
          type: 'string',
          minLength: 1,
          description:
            'What the first turn after the handoff does: the work, the first action, ' +
            'what not to redo; after a clear, also what that context cannot know. Not summarization guidance. ' +
            'No length cap: as long as the next turn needs.',
        },
      },
      // the retention hint is checked at the call: a compact needs it.
      required: ['continuation_prompt'],
      additionalProperties: false,
    },
  })
  // the matcher below is spelled out; say so if the engine named it otherwise.
  if (tool !== TOOL) log($, `the tool registered as ${tool}, not ${TOOL}; the mod will not answer it.`)
  await $.tool.register({
    name: 'context',
    description: CONTEXT_DESCRIPTION,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  })
  await $.command.register({
    name: 'auto-handoff',
    description:
      'Turn auto-handoff (handoffs Claude starts on its own) on or off for this project, turn the handoff in place of ' +
      'an idle compaction on or off, set the context size it hands off around or let it calibrate, show the ' +
      'calibration\'s metrics, or show the state',
    argumentHint: '[on|off|status|idle [on|off]|context-target [size|auto]|metrics [refresh]]',
    immediate: true,
  })
  const { value: asked } = await $.state.get(retry)
  if (asked && asked.due !== null) armRetry($, asked, await $.clock.now())
  await afterReload($)
  await checkVersion($)
  // the calibrated figure is taken at the context's first read, not here: a
  // reload of the mod starts the session again in the middle of a context.
  // not awaited: the session never waits on the network.
  void refreshIfDue($).catch(error => log($, `the fetch of model prices failed: ${reason(error)}`))
  // the status line's dot shows only for a session whose context file
  // exists, so the file is there from the start.
  await writeReading($)
  return next(e)
}

// the session ends, /clear included: every timer stops and the session's
// state goes, so no late callback acts in the conversation that follows.
// the gauge has no reading until that conversation's first response. each
// value of the state contract (types/index.d.ts) is set here; the test
// "every value of the state contract is reset" holds this list to it.
const sessionEnded: Hook<'session.end'> = async ($, e, next) => {
  // a clear crossing waits for the clear's SessionStart; any other end drops it.
  if (e.reason !== 'clear') clearing = null
  stopSeen = null
  typedOver = null
  for (const each of [retryTimer, resendTimer, holdTimer, messageTimer, clearTimer]) each?.cancel()
  retryTimer = null
  resendTimer = null
  holdTimer = null
  messageTimer = null
  clearTimer = null
  waiting = null
  leftToRow = null
  // a continuation still owed (its handoff compacted or cleared) that has
  // not reached claude goes nowhere after this (an idle handoff's waits for
  // the next input, and the operator is away), so it goes in the
  // transcript, as a hand-back's prompts do. after the timers
  // stop, so none fires while this waits; before any state is cleared,
  // because the whole end shares one short time bound.
  const { value: due } = await $.state.get(owed)
  if (due && !due.isGiven) {
    log($, `the session ended (${e.reason}) before the continuation prompt reached Claude.`)
    showOwed($, due)
  }
  await $.state.set(pending, null)
  await $.state.set(retry, null)
  await $.state.set(grant, null)
  await $.state.set(turn, null)
  await $.state.set(failures, null)
  await $.state.set(damageLogged, null)
  await $.state.set(carryLogged, null)
  await $.state.set(floor, null)
  await $.state.set(reminded, null)
  await $.state.set(watch, null)
  await $.state.set(tripwire, null)
  await $.state.set(unread, true)
  await $.state.set(readingLogged, null)
  await $.state.set(switchLogged, null)
  await $.state.set(owed, null)
  await $.state.set(message, null)
  await $.state.set(idle, null)
  await $.state.set(meter, null)
  await $.state.set(pinned, null)
  await $.state.set(resendWait, null)
  await $.state.set(carrying, null)
  await $.state.set(clearWait, null)
  return next(e)
}

// -- the wiring: each hook above, in the order the mod adds them --

export const register: Register = on => {
  on('session.start', sessionStarted)
  on('session.end', sessionEnded)
  on('tool.call', { tool: CONTEXT_TOOL }, readContext)
  on('tool.call', { tool: TOOL }, armHandoff)
  on('tool.call', addNotes)
  on('classic.Stop', goalCheck)
  on('classic.SessionStart', markAtSessionStart)
  on('session.compact', anyCompaction)
  on('prompt.submit', promptEntering)
  on('session.append', { door: CARRIERS, message: { type: 'user' } }, carryOnRow)
  on('command.run', { command: HANDOFF_COMMANDS }, grantFromCommand)
  on('command.run', { command: 'clear' }, lateClear)
  on('turn.start', turnStarted)
  on('turn.step', meterRequest)
  on('command.run', { command: 'auto-handoff' }, switchCommand)
  on('prompt.compose', switchLine)
  on('turn.complete', turnEnded)
}
