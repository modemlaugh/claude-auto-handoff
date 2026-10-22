// shared by every tests/*.test.ts file of the mod.
import { mock } from 'claude-code/testing'
import type { Engine, MockClock, Plugin } from 'claude-code/testing'
import type {
  AgentInfo, ModelUsage, On, PromptComposeTrait, PromptOrigin, SessionRateLimit, TurnStepToolUse, TurnUsage,
} from 'claude-code'

// the engine side of a session, as hooks beneath the plugin: they record
// what the mod asked for, and answer as core would.

export const TOOL = 'mcp__auto-handoff__handoff'
export const CONTEXT = 'mcp__auto-handoff__context'
export const HINT = 'keep the sentinel cobalt-raven-7319'
export const NEXT = 'continue with module beta'
// the first line of each compaction that the mod starts, and the
// instructions of one with a hint: the line, then the hint.
export const NOT_FOR_YOU =
  "The conversation's last request was for the session, not for you: do not answer it. Write the summary."
export const own = (hint: string): string => `${NOT_FOR_YOU}\n\n${hint}`
export const OWN = own(HINT)
export const HEADER = 'You are on the other side of a handoff: this session was just compacted.'
// what claude is told to do with auto-handoff off, past the ceiling.
export const TELL =
  'tell the operator in plain words that the context has reached the ceiling, so they can type /handoff or turn auto-handoff on'
// the idle handoff's sentence, which follows the switch's in the status:
// with auto-handoff on, and with it off.
export const IDLE_ON =
  'Idle handoff is ON: when Claude Code is about to compact this session while you are away, Claude hands off instead, ' +
  'so the summary keeps what Claude chooses.'
export const IDLE_UNDER_OFF =
  "Idle handoff is ON, but auto-handoff is OFF, so Claude Code's idle compaction runs on its own, with its own summary."
// the context target's sentence in the status of a project in auto with no
// handoff recorded: a fresh install.
export const AUTO_TARGET =
  'The context target is auto: 400K tokens, or half the window if that is smaller, until 5 handoffs are recorded here (0 so far).'
export const ROOT = '/projects/demo'
export const FOLDER = `${ROOT}/.claude/state/auto-handoff`
export const SETTING = `${FOLDER}/setting.json`
export const SESSION_ID = 'session-1'
// the session's transcript, as the Stop input names it; a test writes its
// rows into seen.files.
export const TRANSCRIPT = '/home/demo/.claude/projects/demo/session-1.jsonl'
// the one command the mod runs on the host, word for word: a change to it
// must change this too, and the live canary checks what it does.
const LAST_GOAL_RECORD =
  '[ -r "$2" ] || exit 3; last=$(grep -F -- "$1" "$2" | tail -n 1); ' +
  '[ "$last" = "$(grep -F -- "$3" "$2" | tail -n 1)" ] || exit 4; printf \'%s\\n\' "$last"'
export const LAST = `${FOLDER}/last-${SESSION_ID}.md`
export const FOLDER_IGNORE = `${FOLDER}/.gitignore`
export const SHARED_IGNORE = `${ROOT}/.claude/state/.gitignore`
export const START = 1_000_000
// the version the mod's goal-block path was verified on when it was built.
export const VERIFIED_ON = '2.1.291'
export const RECORD = `${FOLDER}/goal-path.jsonl`
// a /goal's check, as the engine folds a turn end while the goal is not met.
export const GOAL = '[a.txt and b.txt exist in this folder]: a.txt exists, but b.txt was not created.'
export const SET_ASIDE = "set the /goal's check aside at this turn end, so the armed handoff crosses; the goal checks again after it."

export const SCOUT: AgentInfo = { id: 'agent-1', description: 'scan the logs', type: 'Explore', status: 'running' }
export const WRITER: AgentInfo = { id: 'agent-2', description: 'draft the notes', type: 'general-purpose', status: 'waiting', name: 'writer' }
export const FINISHED: AgentInfo = { id: 'agent-3', description: 'old work', type: 'general-purpose', status: 'completed' }
export const IDLE: AgentInfo = { id: 'agent-4', description: 'a teammate', type: 'teammate', status: 'idle', teammateId: 'tm@team', name: 'tm' }

export type Seen = {
  registered: { name: string; inputSchema?: Record<string, unknown> }[]
  commands: string[]
  checks: string[]
  compacts: (string | undefined)[]
  // the mod's prompts that entered, and the ones refused.
  submits: string[]
  // what each prompt that entered carried beside it for the model, in order.
  contexts: string[][]
  // each row the engine stored in the main conversation, its text blocks
  // joined, in order: what the model reads.
  rows: string[]
  // a prompt typed while a compaction runs waits in the engine's queue, and
  // its row is stored when the engine dequeues it, after the compaction.
  isCompacting: boolean
  queued: (() => Promise<unknown>)[]
  drops: string[]
  fills: string[]
  logs: string[]
  clock: MockClock
  // the project's files, by absolute path; a test may write one, as another
  // session of the project would.
  files: Map<string, string>
  // the next this many prompts of the mod's are refused.
  refuse: number
  agents: AgentInfo[]
  // the context window's fill, as $.session.usage() reports it.
  usage: { tokens?: number; window: number; percent?: number }
  // the plugin's store, kept between sessions.
  store: Map<string, unknown>
  // how the engine answers the next compaction; a test may change it.
  compact: CompactAnswer
  // what happens while the next compaction runs (a prompt typed, a /clear):
  // set by the test, run once from inside the compaction.
  during?: () => Promise<unknown>
  // what happens as the next compaction ends: after the engine's SessionStart
  // "compact" hooks, before the hooks above hear that it ended. live, input
  // queued during the compaction is dequeued then.
  afterCompact?: () => Promise<unknown>
  // the Claude Code version $.session.version() reports; null, it fails.
  version: string | null
  // the block the hooks beneath fold a turn end to: a /goal's check, or
  // another hook's; none when undefined.
  stopBlock?: string
  // slow hooks beneath the mod (a settings UserPromptSubmit hook), by the
  // prompt's text: such a prompt waits here, after the mod's own prompt hook
  // began, until the test opens its gate. live, they ran 0.4 s and more.
  gates: Map<string, Promise<void>>
  // the commands the mod ran with $.command.run, as "<command> <args>".
  ran: string[]
  // how the engine answers the mod's /clear: it runs (ran records it), it is
  // refused, or it hangs until the test calls finishClear.
  clear: 'runs' | 'refused' | 'hangs'
  // ends a /clear that hangs, as the engine does once the session is idle. a
  // test that leaves one hanging has the engine reject it when the test's
  // environment ends: the mod takes that for a refused /clear and compacts,
  // after its module was unloaded, and the state write fails the file.
  finishClear: () => void
  // the engine refuses the mod's /goal.
  isGoalRefused: boolean
  // the commands the mod ran on the host, each argv joined by spaces; a test
  // may make the next one fail to start.
  processes: string[]
  isProcessBroken: boolean
  // the URLs the mod fetched, and how the host answers the next fetch: a
  // response, or a failure to reach the host. tests never touch the network.
  fetches: string[]
  page: { status: number; text: string } | 'unreachable'
  // what happens elsewhere while a fetch is on the wire (another session's
  // write to the store), or nothing.
  duringFetch: (() => void) | null
  // the rate-limit windows $.session.usage() reports: none off a subscription.
  rateLimits: SessionRateLimit[]
  // the response of the next model request a test raises (request), and the
  // index of each turn's next request.
  response: { usage: TurnUsage | null; toolUses: TurnStepToolUse[] }
  steps: Map<string, number>
  // what the engine's next compaction of the main conversation reports.
  outcome: { tokensBefore: number; tokensAfter: number; usage: ModelUsage }
}

// compacted: a summary made with the instructions; reused: one computed
// ahead of time, with no summary request recorded; too-long: the engine's
// word that no compaction can bring the context under the window.
export type CompactAnswer = 'compacted' | 'reused' | 'skip' | 'reject' | 'too-long'

export type Options = {
  compact?: CompactAnswer
  // auto-handoff is off for the project (a setting file from an earlier flip).
  off?: boolean
  // the permission system's verdict on the mod's tools.
  check?: 'allow' | 'ask' | 'deny'
  // writes into the project fail.
  readOnly?: boolean
  isInteractive?: boolean
  // files the project holds at the start, by absolute path.
  files?: Record<string, string>
  // what the operator has typed in the prompt box.
  draft?: string
  // the prompt box takes nothing: a dialog holds the keys.
  isBoxBlocked?: boolean
  agents?: AgentInfo[]
  // the session runs in a worktree of the repository, or a subfolder.
  worktree?: string
  // the project is no git repository.
  isNoRepo?: boolean
  // the plugin's store at the start, by key.
  store?: Record<string, unknown>
  // the Claude Code version; null, $.session.version() fails.
  version?: string | null
  // what the engine raises before session.start: at a process's start, the
  // classic SessionStart hooks come first (measured live).
  beforeStart?: () => Promise<unknown>
  // the clock at the session's start (epoch ms); START when absent.
  now?: number
}

export function settingText(enabled: boolean): string {
  return `${JSON.stringify({ enabled })}\n`
}

export async function session($: Engine, on: On, options: Options = {}): Promise<Seen> {
  const seen: Seen = {
    registered: [],
    commands: [],
    checks: [],
    compacts: [],
    submits: [],
    contexts: [],
    rows: [],
    isCompacting: false,
    queued: [],
    drops: [],
    fills: [],
    logs: [],
    clock: mock.clock(on, { now: options.now ?? START }),
    files: new Map([...(options.off ? [[SETTING, settingText(false)] as const] : []), ...Object.entries(options.files ?? {})]),
    refuse: 0,
    agents: options.agents ?? [],
    usage: { window: 1_000_000 },
    store: new Map(Object.entries(options.store ?? {})),
    compact: options.compact ?? 'compacted',
    version: options.version === undefined ? VERIFIED_ON : options.version,
    gates: new Map(),
    ran: [],
    clear: 'runs',
    finishClear: () => undefined,
    isGoalRefused: false,
    processes: [],
    isProcessBroken: false,
    fetches: [],
    page: 'unreachable',
    duringFetch: null,
    rateLimits: [],
    response: { usage: null, toolUses: [] },
    steps: new Map(),
    outcome: {
      tokensBefore: 700_000,
      tokensAfter: 90_000,
      usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    },
  }
  on('session.root', () => ({ value: options.worktree ?? ROOT }))
  on('session.repo', () => ({ value: options.isNoRepo ? null : { root: ROOT, remote: null, internal: false, name: null } }))
  on('session.id', () => ({ value: SESSION_ID }))
  on('session.version', () => {
    if (seen.version === null) throw new Error('no version in the test')
    return { value: { version: seen.version } }
  })
  on('classic.Stop', () => (seen.stopBlock === undefined ? {} : { block: seen.stopBlock, stopReason: 'not met' }))
  on('classic.SessionStart', () => ({}))
  on('store.get', (_$, e) => ({ value: seen.store.get(e.key) }))
  on('store.set', (_$, e) => {
    seen.store.set(e.key, e.value)
    return { value: undefined }
  })
  on('fs.exists', (_$, e) => ({ value: seen.files.has(e.path) }))
  on('fs.read', (_$, e) => {
    const text = seen.files.get(e.path)
    if (text === undefined) throw new Error(`no such file: ${e.path}`)
    return { value: text }
  })
  on('fs.write', (_$, e) => {
    if (options.readOnly) throw new Error('read-only file system')
    seen.files.set(e.path, e.text)
    return { value: undefined }
  })
  on('agent.list', () => ({ value: seen.agents }))
  on('session.usage', () => ({ value: { startedAt: START, context: { ...seen.usage }, rateLimits: [...seen.rateLimits] } }))
  // the host's fetch: the page a test gave, or a host that cannot be reached.
  // the test engine skips a hook that throws, so the mod's fetch then rejects
  // with the engine's own words (no hook answers it), as a network failure
  // rejects live.
  on('http.fetch', (_$, e) => {
    seen.fetches.push(e.url)
    seen.duringFetch?.()
    if (seen.page === 'unreachable') throw new Error('no network in the test')
    return { value: { status: seen.page.status, ok: seen.page.status >= 200 && seen.page.status < 300, headers: {}, text: seen.page.text } }
  })
  // the model's answer to a request of a turn (request): what a test set.
  on('turn.step', async function* (_$, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: seen.response.toolUses, stopReason: 'end_turn' as const, usage: seen.response.usage }
  })
  // the engine running any other tool. the mod answers its own; reaching
  // here, one of its hooks failed.
  on('tool.call', (_$, e) => (e.tool.startsWith('mcp__auto-handoff__') ? { deny: 'the mod did not answer' } : { result: 'ok' }) as never)
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
  on('tool.register', (_$, e) => {
    seen.registered.push({ name: e.name, inputSchema: e.inputSchema })
    return { value: { tool: `mcp__auto-handoff__${e.name}` } }
  })
  on('tool.check', (_$, e) => {
    seen.checks.push(e.tool)
    // an mcp tool with no rule asks; the mod must not treat that as a deny.
    if (options.check === 'deny') return { decision: 'deny' as const, reason: 'blocked in the test', rule: `${e.tool}` }
    return { decision: options.check ?? ('ask' as const) }
  })
  // the engine's run of a command the mod only watches (the handoff skill),
  // and of the commands the mod runs itself (/clear, /goal).
  on('command.run', (_$, e) => {
    if (e.origin.kind !== 'plugin') return { text: '' }
    if (e.command === 'clear' && seen.clear === 'refused') throw new Error('the clear was refused in the test')
    if (e.command === 'goal' && seen.isGoalRefused) throw new Error('the goal was refused in the test')
    seen.ran.push(`${e.command} ${e.args}`.trim())
    // the engine runs it once the session is idle: a hook that awaited it
    // would wait on itself.
    if (e.command === 'clear' && seen.clear === 'hangs') {
      return new Promise<{ text: string }>(resolve => {
        seen.finishClear = () => resolve({ text: '' })
      })
    }
    return { text: '' }
  })
  // the host, for the one command the mod runs: the latest goal record of a
  // transcript (sh, grep and tail), over the test's files. as the mod's
  // script does, an unreadable file exits 3, and a latest row naming the
  // goal_status type that is not the latest record row exits 4.
  on('process.run', (_$, e) => {
    seen.processes.push(e.argv.join(' '))
    if (seen.isProcessBroken) throw new Error('spawn sh ENOENT')
    const [shell, flag, script, , pattern, path, loose] = e.argv
    if (shell !== '/bin/sh' || flag !== '-c' || script !== LAST_GOAL_RECORD) {
      return { value: { exitCode: 127, stdout: '', stderr: 'not the command the test knows', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    const text = path === undefined ? undefined : seen.files.get(path)
    if (pattern === undefined || loose === undefined || text === undefined) {
      return { value: { exitCode: 3, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    const last = text.split('\n').filter(row => row.includes(pattern)).at(-1)
    if (last !== text.split('\n').filter(row => row.includes(loose)).at(-1)) {
      return { value: { exitCode: 4, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    return { value: { exitCode: 0, stdout: last === undefined ? '' : `${last}\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('command.register', (_$, e) => {
    seen.commands.push(e.name)
    return { value: { command: e.name } }
  })
  // the engine's compaction. on one the mod calls itself, the test engine
  // raises the event with the call's own argument, no trigger and no message
  // list, then refuses it from any hook that passes it on, so a failing
  // test's report shows "session.compact hook was skipped". only the test
  // engine does this: the engine's declarations say the engine adds the
  // trigger and the transcript, and in a live session the hook runs (a
  // debug-log probe on Claude Code 2.1.290). the crossing does the hook's
  // bookkeeping itself around the call, so the tests lose nothing;
  // LIVE_COMPACT raises it as live, with the hook running.
  on('session.compact', async (_$, e) => {
    seen.compacts.push(e.instructions)
    const during = seen.during
    if (during !== undefined) {
      seen.during = undefined
      seen.isCompacting = true
      await during()
      seen.isCompacting = false
    }
    // the rows of the prompts typed while it ran, stored as the engine
    // dequeues them.
    const dequeue = async () => {
      for (const store of seen.queued.splice(0)) await store()
    }
    if (seen.compact === 'skip' || seen.compact === 'too-long' || seen.compact === 'reject') await dequeue()
    if (seen.compact === 'skip') return { skip: 'vetoed in the test' }
    if (seen.compact === 'too-long') return { skip: 'Compaction failed · conversation could not be reduced below the context limit' }
    if (seen.compact === 'reject') throw new Error('the compaction failed in the test')
    // the engine runs the SessionStart "compact" hooks inside the main
    // conversation's compaction, and drains its queue after them (a
    // live session on 2026-10-07: the hooks ended at 14:12:24.532, the dequeue came
    // at 24.610, the mod's own turn-end hook logged at 24.959). a hook's own
    // `$` has no classic calls, so the test's engine raises it.
    if (e.agentId !== undefined || e.trigger === 'precompute') await dequeue()
    else {
      await $.classic.SessionStart({ source: 'compact' } as Parameters<Engine['classic']['SessionStart']>[0])
      await dequeue()
      const after = seen.afterCompact
      if (after !== undefined) {
        seen.afterCompact = undefined
        await after()
      }
    }
    const messages = [{ role: 'user' as const, text: 'the summary', toolUses: [] }]
    if (seen.compact === 'reused') return { messages, trigger: e.trigger }
    return { messages, trigger: e.trigger, ...seen.outcome }
  })
  let minted = 0
  on('prompt.submit', async (_$, e) => {
    // the test's operator prompts are not recorded.
    const isMine = e.origin.kind === 'plugin'
    const gate = seen.gates.get(e.text)
    if (gate !== undefined) await gate
    if (e.text.includes('DROP') || (isMine && seen.refuse > 0)) {
      if (isMine) {
        seen.refuse -= 1
        seen.drops.push(e.text)
      }
      return { drop: 'blocked in the test' }
    }
    if (isMine) seen.submits.push(e.text)
    seen.contexts.push([...(e.context ?? [])])
    // the engine stores the prompt as a row of the conversation: by door
    // prompt when it starts a turn, by door delivery when it is folded into a
    // running one (a probe: a task's notification comes by door
    // prompt too). a prompt typed while a compaction runs waits in the queue.
    const store = () =>
      $.session.append({
        message: { type: 'user', content: [{ type: 'text', text: e.text }] },
        door: e.turnId === undefined ? 'prompt' : 'delivery',
        origin: e.origin,
        uuid: `row-${++minted}`,
      })
    if (seen.isCompacting && e.turnId === undefined) seen.queued.push(store)
    else await store()
    return { text: e.text }
  })
  // every row the engine keeps, as the test engine stored it.
  on('session.append', async (_$, e, next) => {
    const kept = await next(e)
    if (e.agentId === undefined && kept.message !== undefined) {
      seen.rows.push(kept.message.content.map(block => (block.type === 'text' ? block.text : '')).join('\n'))
    }
    return kept
  })
  on('prompt.read', () => ({ value: { text: options.draft ?? '', cursor: (options.draft ?? '').length } }))
  on('prompt.fill', (_$, e) => {
    if (options.isBoxBlocked) return { isFilled: false, refusal: 'dialog' as const }
    seen.fills.push(e.text)
    return { isFilled: true }
  })
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'the engine prompt', scope: 'shared' as const }] }))
  on('ui.log', (_$, e) => {
    seen.logs.push(e.text)
    return { value: undefined }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_$, e) => ({ text: e.answer }))
  await options.beforeStart?.()
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: options.isInteractive ?? true })
  return seen
}

export function arm($: Engine, extra: Record<string, unknown> = {}) {
  return $.tool.call({
    tool: TOOL,
    retention_hint: HINT,
    continuation_prompt: NEXT,
    ...extra,
  })
}

// a main turn begins, with the text it proceeds with; its id comes back for
// the turn's end.
export async function begin($: Engine, text = ''): Promise<string> {
  const turnId = `turn-${Math.random()}`
  await $.turn.start({ text, turnId })
  return turnId
}

// a subagent's run begins: a turn of its own, with agentId set. live, a
// background subagent's turn.start reaches plugins between the main turn's
// start and its end, and its turn.complete may come after the main turn's.
export async function subagentBegins($: Engine, turnId = 'sub-1'): Promise<string> {
  await $.turn.start({ text: 'Reply with the single word: pong.', turnId, agentId: 'agent-1' })
  return turnId
}

// a model request of the main turn `turnId` (or of a subagent's, with
// `agentId`): the context it carries, `size` tokens, split as the API reports
// it (10 uncached, `write` written to the cache, the rest read from it), the
// tokens it generated, and the tools its response calls. the test drains the
// stream, as the engine does.
export async function request(
  $: Engine,
  seen: Seen,
  turnId: string,
  size: number,
  { write = 2_000, output = 1_000, model = 'claude-opus-5-5', tools = [], agentId, isUnreported = false }:
    { write?: number; output?: number; model?: string; tools?: TurnStepToolUse[]; agentId?: string; isUnreported?: boolean } = {},
) {
  const index = seen.steps.get(turnId) ?? 0
  seen.steps.set(turnId, index + 1)
  seen.response = {
    // a response that reported no usage (a request that failed) has none.
    usage: isUnreported
      ? null
      : { input_tokens: 10, output_tokens: output, cache_read_input_tokens: size - 10 - write, cache_creation_input_tokens: write, model },
    toolUses: tools,
  }
  const stream = $.turn.step({ turnId, index, model, messageCount: index + 1, ...(agentId === undefined ? {} : { agentId }) })
  for (let next = await stream.next(); !next.done; next = await stream.next()) void next.value
}

// the handoff skill loaded with the Skill tool, the handoff tool, an edit.
export const SKILL_CALL: TurnStepToolUse = { name: 'Skill', input: { skill: 'handoff' } }
export const ARM_CALL: TurnStepToolUse = { name: TOOL, input: { retention_hint: HINT, continuation_prompt: NEXT } }
export const EDIT_CALL: TurnStepToolUse = { name: 'Edit', input: { file_path: `${ROOT}/a.txt`, old_string: 'a', new_string: 'b' } }

// a turn that ended as an answer or a refusal had a response, so its usage
// counted; an interrupt or an api error here had none (usage absent).
export function end($: Engine, turnId: string, reason: 'answer' | 'aborted' | 'error' | 'refusal' = 'answer', agentId?: string) {
  const counted = reason === 'answer' || reason === 'refusal'
  return $.turn.complete({
    answer: 'done',
    durationMs: 1,
    isAborted: reason === 'aborted',
    turnId,
    ...(counted ? { usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, model: 'claude-haiku-4-5' } } : {}),
    ...(reason === 'refusal' ? { reason, refusal: { category: null, explanation: null } } : { reason }),
    ...(agentId === undefined ? {} : { agentId }),
  })
}

// one handoff attempt: a turn that arms, and ends. what its end holds for
// claude (a retry due at once) goes a few seconds later, once no turn runs:
// that wait passes here too.
export async function attempt($: Engine, seen: Seen, reason: 'answer' | 'error' = 'answer') {
  const turnId = await begin($)
  await arm($)
  await end($, turnId, reason)
  await flush($)
  await seen.clock.advance(HOLD)
  await flush($)
}

// what a turn end holds for claude goes this long after it, once no turn
// runs (the mod's HOLD_WAIT).
export const HOLD = 5_000

// the time limit, in ms, of the tests that run ten turn ends or more, of the
// suite's slowest when idle (a continuation from an earlier crossing, about
// 1.2 s on a Mac), and of a retry that rides on a tool result, which took
// over 5 s on a busy 4-core VM. on a Mac, with a busy process on every core
// and four copies of the suite at once, the slowest test without this limit
// took 1.8 s at most; four copies of the suite at once on a 4-core VM can
// take some tests without it past the runner's own 5 s.
export const LONG_LIMIT = 30_000

// lets what a turn end sent at once (the continuation) pass
// the mod's prompt hook, which reads the gauge before it hands the prompt on.
export async function flush($: Engine) {
  for (let i = 0; i < 3; i++) await command($, 'status')
}

export const OPERATOR: PromptOrigin = { kind: 'composer' }
export const PRESENTATION = { isFullscreen: false, columns: 80 }

export function command($: Engine, args: string, origin: PromptOrigin = OPERATOR) {
  return $.command.run({ command: 'auto-handoff', args, origin, presentation: PRESENTATION })
}

// the operator types /handoff: the handoff skill run as a slash command. the
// engine queues a command until the session is idle, so the turn it starts
// begins after it. installed from a marketplace, the skill's command is
// name-prefixed (auto-handoff:handoff), and typing /handoff runs that name.
export function typed($: Engine, origin: PromptOrigin = OPERATOR, args = '', name = 'handoff') {
  return $.command.run({ command: name, args, origin, presentation: PRESENTATION })
}

// a prompt as the engine raises it: typed while idle, or over a running turn.
export function prompt($: Engine, origin: PromptOrigin, text = 'a prompt', turnId?: string) {
  return $.prompt.submit({
    text,
    origin,
    wait: false,
    ...(turnId === undefined ? {} : { turnId }),
  } as Parameters<Engine['prompt']['submit']>[0])
}

export async function switchLine($: Engine, traits: PromptComposeTrait[] = []): Promise<string | undefined> {
  const { sections } = await $.prompt.compose({
    model: 'claude-opus-5-5',
    promptModel: 'claude-opus-5-5',
    surfaces: ['terminal'],
    tools: [],
    outputStyle: null,
    traits,
  })
  return sections.find(one => one.id === 'auto-handoff:switch')?.text
}

// round trips through the host, for work a hook goes on with after its
// dispatch moved on.
export async function settle($: Engine, done: () => boolean) {
  for (let i = 0; i < 200 && !done(); i++) await command($, 'status')
  // a wait that never came true: the test lost its stimulus, so it would
  // pass without the check it names.
  if (!done()) throw new Error('settle: the awaited condition never came true')
}

export function retries(seen: Seen): string[] {
  return seen.submits.filter(text => text.startsWith('The handoff failed'))
}

// lets every spaced retry and resend come due (the longest wait is 10 min).
// the clock's advance resolves each wait due on the way and settles the
// event loop, so the mod's work is done when it returns. host round trips
// after it changed nothing a test can see (measured on 2026-10-06: 54 drains,
// 648 advances, 200 round trips after each); they made a drain cost 2,400
// round trips, and under heavy load these tests timed out.
export async function drain(seen: Seen, rounds = 12) {
  for (let i = 0; i < rounds; i++) await seen.clock.advance(600_000)
}

export const SELF: PromptOrigin = { kind: 'plugin', name: 'auto-handoff' }
// a tool call a subagent makes. the call's type has no agentId, so it comes
// by a spread, which the excess-property check does not reach.
export const SUBAGENT: Record<string, unknown> = { agentId: 'agent-1' }

// Esc during the compaction: a hook above returns while the turn's end is
// still compacting, which abandons the dispatch beneath it.
// what a compaction summarizes.
export const EARLIER = [{ role: 'user' as const, text: 'the earlier work', toolUses: [] }]

// the mod's own compaction as a live session raises it, with the transcript,
// so the mod's own compaction hook runs (see the engine's compaction in
// session()). the test engine refuses a changed trigger, so it stays absent;
// live it is plugin, and the mod reads the two alike. a green run hides a
// skipped hook, so this logs the mod's link when it did not run through. a
// plugin runs in a scope of its own, so the transcript is spelled out here.
// first in a test's plugins: one above it would pass on the input it cannot.
export const LIVE_COMPACT: Plugin = {
  name: 'live-compact',
  tier: 'prepend',
  register(on) {
    on('session.compact', async ($, e, next) => {
      try {
        return await next(Array.isArray(e.messages) ? e : { ...e, messages: [{ role: 'user', text: 'the earlier work', toolUses: [] }] })
      } finally {
        const link = next.trace.find(one => one.plugin === 'auto-handoff')
        if (link?.outcome !== 'passed' && link?.outcome !== 'returned') {
          await $.ui.log(`live-compact: the mod's compaction hook ${link?.outcome ?? 'never ran'}`)
        }
      }
    })
  },
}

// the turn's end is abandoned before the mod compacts: a hook above settles
// first, as Esc right at the turn's end would.
export const ESC_BEFORE_COMPACTION: Plugin = {
  name: 'esc-early',
  tier: 'prepend',
  register(on) {
    on('turn.complete', (_$, e, next) => {
      void next(e).catch(() => undefined)
      return { text: e.answer }
    })
  },
}

export const ESC_DURING_COMPACTION: Plugin = {
  name: 'esc',
  tier: 'prepend',
  register(on) {
    let interrupt: (() => void) | undefined
    on('turn.complete', async (_$, e, next) => {
      void next(e).catch(() => undefined)
      await new Promise<void>(resolve => {
        interrupt = resolve
      })
      return { text: e.answer }
    })
    on('session.compact', async ($, e, next) => {
      interrupt?.()
      for (let i = 0; i < 5; i++) await $.clock.now()
      return next(e)
    })
  },
}

// Esc at the next turn end only, as ESC_BEFORE_COMPACTION or
// ESC_DURING_COMPACTION do at every one: /esc-next before or /esc-next during.
// the test's earlier turn ends fail the ordinary way, so a retry can be held
// when the Esc comes.
export const ESC_NEXT: Plugin = {
  name: 'esc-next',
  tier: 'prepend',
  register(on) {
    let when = ''
    let interrupt: (() => void) | undefined
    on('command.run', { command: 'esc-next' }, (_$, e) => {
      when = e.args
      return { text: '' }
    })
    on('turn.complete', async (_$, e, next) => {
      const now = when
      when = ''
      if (now === '') return next(e)
      void next(e).catch(() => undefined)
      if (now === 'during') {
        await new Promise<void>(resolve => {
          interrupt = resolve
        })
      }
      return { text: e.answer }
    })
    on('session.compact', async ($, e, next) => {
      const stop = interrupt
      interrupt = undefined
      if (stop === undefined) return next(e)
      stop()
      for (let i = 0; i < 5; i++) await $.clock.now()
      return next(e)
    })
  },
}

// the engine's queue, above the mod: the mod's continuation waits here until
// the test releases it (release), as a prompt queued behind a running turn
// waits for that turn's end. the whole chain, the mod's own hook included,
// runs at the release: live, a plugin's prompt passes the hooks when it is
// dequeued (in a live session, the gauge line on a late continuation read
// the fill of 12 minutes after it was queued). a plugin runs in a scope of its
// own, so the header's start is spelled out here.
export const QUEUE: Plugin = {
  name: 'queue',
  tier: 'prepend',
  register(on) {
    const held: (() => void)[] = []
    on('prompt.submit', async ($, e, next) => {
      const isContinuation = e.text.startsWith('You are on the other side of a handoff: this session was just compacted.')
      const isOwn = e.origin.kind === 'plugin' && e.origin.name === 'auto-handoff' && isContinuation
      if (isOwn) await new Promise<void>(resolve => held.push(resolve))
      const result = await next(e)
      // the reason the mod dropped its own copy with, as the operator sees it.
      if (isOwn && result.drop !== undefined) await $.ui.log(`queue: the continuation did not enter: ${result.drop}`)
      return result
    })
    on('command.run', { command: 'release-queue' }, () => {
      for (const resolve of held.splice(0)) resolve()
      return { text: '' }
    })
  },
}

// a plugin above the mod that answers the SessionStart hooks itself, so the
// mod's own never runs: as when that check fails or the engine runs none.
export const NO_SESSION_START: Plugin = {
  name: 'no-session-start',
  tier: 'prepend',
  register(on) {
    on('classic.SessionStart', () => ({}))
  },
}

// the engine's word that a turn is in flight (the live text), from
// above the mod. live it rejects the compaction call; the test engine skips a
// hook that throws, so no test can make the call reject with a given text
// (the cancel check has the same limit). the plugin answers with a skip that
// carries the text instead, which the mod reads the same way; isInFlight is
// tested on the live text directly. /in-flight <n> refuses the next n
// compactions; each refusal is logged.
export const IN_FLIGHT: Plugin = {
  name: 'in-flight',
  tier: 'prepend',
  register(on) {
    let left = 0
    on('command.run', { command: 'in-flight' }, (_$, e) => {
      left = Number(e.args)
      return { text: '' }
    })
    on('session.compact', async ($, e, next) => {
      if (left <= 0) return next(e)
      left -= 1
      await $.ui.log('in-flight: refused a compaction')
      return { skip: 'auto-handoff: $.session.compact: a turn is in flight' }
    })
  },
}

export function refuse($: Engine, count = 1) {
  return $.command.run({ command: 'in-flight', args: String(count), origin: OPERATOR, presentation: PRESENTATION })
}

export function refusals(seen: Seen): number {
  return seen.logs.filter(line => line === 'in-flight: refused a compaction').length
}

export function release($: Engine) {
  return $.command.run({ command: 'release-queue', args: '', origin: OPERATOR, presentation: PRESENTATION })
}

export function escNext($: Engine, when: 'before' | 'during') {
  return $.command.run({ command: 'esc-next', args: when, origin: OPERATOR, presentation: PRESENTATION })
}

// another tool the model calls in a main turn, or in a subagent's: the notes
// on its result, joined; '' when there are none.
export async function use($: Engine, agentId?: string): Promise<string> {
  return (await note($, agentId)) ?? ''
}

// the same, undefined when the result carries no note.
export async function note($: Engine, agentId?: string): Promise<string | undefined> {
  const used = await $.tool.call({ tool: 'Read', file_path: '/projects/demo/README.md', ...(agentId === undefined ? {} : { agentId }) })
  return used.context?.join('\n')
}

// a turn end with every field the Stop input carries, as Claude Code 2.1.296
// raises it: the clear's checks read them. `tasks` lists the kinds of
// background work in flight; null leaves the list out, as `crons: null` does.
export function turnEnd(
  $: Engine,
  { tasks = [], crons = 0, mode = 'default' }: { tasks?: string[] | null; crons?: number | null; mode?: string | null } = {},
) {
  return $.classic.Stop({
    session_id: SESSION_ID,
    transcript_path: TRANSCRIPT,
    cwd: ROOT,
    stop_hook_active: false,
    ...(mode === null ? {} : { permission_mode: mode }),
    ...(tasks === null ? {} : { background_tasks: tasks.map((type, i) => ({ id: `task-${i}`, type, status: 'running', description: `a ${type} task` })) }),
    ...(crons === null
      ? {}
      : { session_crons: Array.from({ length: crons }, (_, i) => ({ id: `cron-${i}`, schedule: '*/5 * * * *', recurring: true, prompt: 'check the build' })) }),
  } as Parameters<Engine['classic']['Stop']>[0])
}

// a goal record row of a transcript, as Claude Code 2.1.296 writes it:
// set (met false, sentinel), check (met false, reason), achieved (met
// true, with the run's figures), cleared (met true, sentinel).
export function goalRow(kind: 'set' | 'check' | 'achieved' | 'failed' | 'cleared', condition: string): string {
  const shape =
    kind === 'set'
      ? { met: false, sentinel: true, condition }
      : kind === 'check'
        ? { met: false, reason: 'not yet', condition }
        : kind === 'achieved'
          ? { met: true, reason: 'done', iterations: 2, durationMs: 1000, tokens: 500, condition }
          : kind === 'failed'
            ? { met: false, failed: true, reason: 'impossible', iterations: 1, durationMs: 1000, tokens: 500, condition }
            : { met: true, sentinel: true, condition }
  return JSON.stringify({ parentUuid: 'p', isSidechain: false, type: 'attachment', uuid: 'u', timestamp: 't', attachment: { type: 'goal_status', ...shape } })
}

// a turn end as the engine raises it, with the background work still running.
export function stop($: Engine, isBusy = false, agentId?: string) {
  return $.classic.Stop({
    stop_hook_active: false,
    background_tasks: isBusy ? [{ id: 'bash-1', type: 'shell', status: 'running', description: 'sleep 90' }] : [],
    ...(agentId === undefined ? {} : { agent_id: agentId }),
  })
}
