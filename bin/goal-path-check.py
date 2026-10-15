#!/usr/bin/env python3
# usage: goal-path-check.py <transcript> <project>
#
# the verdict of the goal-path canary (bin/canary-goal-path.sh), from the
# transcript alone: the handoff was armed and the mod set the /goal's check
# aside, the session compacted, claude saw no goal message before the
# crossing, the next context wrote b.txt, the goal was met, the mod saw no
# turn go on after the arm, and no other session's message reached the run.
# one line per check; exit 0 when every check passes, else 1.
import json, os, subprocess, sys

if len(sys.argv) != 3:
    sys.exit('usage: goal-path-check.py <transcript> <project>')
path, proj = sys.argv[1], sys.argv[2]
rows = [json.loads(line) for line in open(path)]
boundary = next((i for i, r in enumerate(rows) if r.get('type') == 'system' and r.get('subtype') == 'compact_boundary'), None)
def tool_uses(r):
    c = (r.get('message') or {}).get('content')
    return [b for b in c if isinstance(b, dict) and b.get('type') == 'tool_use'] if isinstance(c, list) else []
before = rows if boundary is None else rows[:boundary]
after = [] if boundary is None else rows[boundary:]
armed = any(u.get('name') == 'mcp__auto-handoff__handoff' for r in before for u in tool_uses(r))
set_aside = any(r.get('type') == 'system' and "set the /goal's check aside" in str(r.get('content')) for r in before)
went_on = [str(r.get('content')) for r in rows if r.get('type') == 'system' and 'a turn with an armed handoff went on' in str(r.get('content'))]
# the goal's message itself, not a text that quotes it (the handoff skill does).
feedback = any(r.get('type') == 'user' and isinstance((r.get('message') or {}).get('content'), str)
               and r['message']['content'].lstrip().startswith('Stop hook feedback:') for r in before)
blocks = sum(1 for r in before if r.get('type') == 'attachment' and (r.get('attachment') or {}).get('type') == 'goal_status'
             and (r['attachment'].get('met') is False) and not r['attachment'].get('sentinel'))
b_after = any(u.get('name') == 'Write' and str((u.get('input') or {}).get('file_path', '')).endswith('/b.txt') for r in after for u in tool_uses(r))
met = any(r.get('type') == 'attachment' and (r.get('attachment') or {}).get('type') == 'goal_status' and r['attachment'].get('met') is True
          and r['attachment'].get('condition') and not r['attachment'].get('sentinel') for r in rows)
# another session's message is one more queued input: the run proves nothing.
peers = subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'peer-message-rows.py'), path],
                       capture_output=True, text=True)
checks = [
    ('the handoff was armed before the crossing', armed, ''),
    ("the mod set the goal's check aside", set_aside, ''),
    ('the session compacted (the handoff crossed)', boundary is not None, ''),
    ("claude saw no goal message before the crossing", not feedback and blocks == 0, ''),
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
