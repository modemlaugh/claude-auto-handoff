#!/usr/bin/env python3
# usage: goal-path-check.py [--send-back] <transcript> <project>
#
# the verdict of the goal-path canary (bin/canary-goal-path.sh), from the
# transcript alone: the handoff was armed and the mod set the /goal's check
# aside, the mod dropped no handoff, the session compacted, claude saw no
# goal message before the crossing, the next context wrote b.txt, the goal
# was met, the mod saw no turn go on after the arm, and no other session's
# message reached the run.
# with --send-back, the canary's case in which the goal sends claude back
# before the arm: in place of "no goal message before the crossing", the
# goal sent claude back once before the arm, a subagent ran in the turn that
# armed, before the arm (no turn ended between them; a send-back ends none),
# and claude saw no goal message between the arm and the crossing.
# one line per check; exit 0 when every check passes, else 1.
import json, os, subprocess, sys

args = sys.argv[1:]
send_back = args[:1] == ['--send-back']
if send_back:
    args = args[1:]
if len(args) != 2:
    sys.exit('usage: goal-path-check.py [--send-back] <transcript> <project>')
path, proj = args
# the canary reads the transcript while the session may still be writing
# its last row, so a last row that does not parse is skipped, as
# peer-message-rows.py skips one. a row before it that does not parse is no
# write in progress, and skipping it could hide the very row a check looks
# for (a drop, the boundary), so it fails the run. a blank line holds no row.
# a last row cut inside a character reads with a replacement character.
def parse(line):
    try:
        row = json.loads(line)
    except ValueError:
        return None
    return row if isinstance(row, dict) else None
lines = [line for line in open(path, encoding='utf-8', errors='replace') if line.strip()]
parsed = [parse(line) for line in lines]
broken = [n for n, row in enumerate(parsed[:-1], 1) if row is None]
rows = [row for row in parsed if row is not None]
boundary = next((i for i, r in enumerate(rows) if r.get('type') == 'system' and r.get('subtype') == 'compact_boundary'), None)
def tool_uses(r):
    c = (r.get('message') or {}).get('content')
    return [b for b in c if isinstance(b, dict) and b.get('type') == 'tool_use'] if isinstance(c, list) else []
def uses(r, tool):
    return any(u.get('name') == tool for u in tool_uses(r))
before = rows if boundary is None else rows[:boundary]
after = [] if boundary is None else rows[boundary:]
arm_at = next((i for i, r in enumerate(before) if uses(r, 'mcp__auto-handoff__handoff')), None)
armed = arm_at is not None
set_aside = any(r.get('type') == 'system' and "set the /goal's check aside" in str(r.get('content')) for r in before)
# the mod's own line for an arm it dropped at a turn end: told of it, claude
# may arm again, and that handoff crossing would hide the drop.
dropped = any(r.get('type') == 'system' and 'dropped a stale handoff' in str(r.get('content')) for r in before)
went_on = [str(r.get('content')) for r in rows if r.get('type') == 'system' and 'a turn with an armed handoff went on' in str(r.get('content'))]
# the goal's message itself, not a text that quotes it (the handoff skill does).
def is_feedback(r):
    return (r.get('type') == 'user' and isinstance((r.get('message') or {}).get('content'), str)
            and r['message']['content'].lstrip().startswith('Stop hook feedback:'))
def is_block(r):
    return (r.get('type') == 'attachment' and (r.get('attachment') or {}).get('type') == 'goal_status'
            and r['attachment'].get('met') is False and not r['attachment'].get('sentinel'))
# the goal's messages in a stretch of rows: (feedback rows, blocks).
def goal_messages(part):
    return sum(1 for r in part if is_feedback(r)), sum(1 for r in part if is_block(r))
if send_back:
    head = before if arm_at is None else before[:arm_at]
    tail = [] if arm_at is None else before[arm_at:]
    agent_at = max((i for i, r in enumerate(head) if uses(r, 'Agent')), default=None)
    goal_checks = [
        ('the goal sent claude back once before the arm', armed and goal_messages(head) == (1, 1), ''),
        ('a subagent ran in the turn that armed, before the arm', armed and agent_at is not None
         and not any(r.get('type') == 'system' and r.get('subtype') == 'turn_duration' for r in head[agent_at:]), ''),
        ('claude saw no goal message between the arm and the crossing', armed and goal_messages(tail) == (0, 0), ''),
    ]
else:
    goal_checks = [("claude saw no goal message before the crossing", goal_messages(before) == (0, 0), '')]
b_after = any(u.get('name') == 'Write' and str((u.get('input') or {}).get('file_path', '')).endswith('/b.txt') for r in after for u in tool_uses(r))
met = any(r.get('type') == 'attachment' and (r.get('attachment') or {}).get('type') == 'goal_status' and r['attachment'].get('met') is True
          and r['attachment'].get('condition') and not r['attachment'].get('sentinel') for r in rows)
# another session's message is one more queued input: the run proves nothing.
peers = subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'peer-message-rows.py'), path],
                       capture_output=True, text=True)
checks = [
    ('every row before the last is whole JSON', not broken, 'rows ' + ', '.join(map(str, broken))),
    ('the handoff was armed before the crossing', armed, ''),
    ("the mod set the goal's check aside", set_aside, ''),
    ('the mod dropped no handoff before the crossing', not dropped, ''),
    ('the session compacted (the handoff crossed)', boundary is not None, ''),
    *goal_checks,
    ('the next context wrote b.txt', b_after and os.path.exists(os.path.join(proj, 'b.txt')), ''),
    ('the goal was met', met, ''),
    # the mod's own line: the turn went on after a turn end, so the crossing
    # did not come at the goal's first check.
    ('the mod saw no turn go on after the arm', not went_on, ''),
    ("no other session's message reached the run", peers.returncode == 0, (peers.stdout + peers.stderr).strip().replace('\n', '; ')),
]
for name, ok, detail in checks:
    print(('pass  ' if ok else 'FAIL  ') + name + (f' ({detail})' if detail and not ok else ''))
for line in went_on:
    print('note  ' + line)
sys.exit(0 if all(ok for _, ok, _ in checks) else 1)
