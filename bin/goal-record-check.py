#!/usr/bin/env python3
# usage: goal-record-check.py <register.ts> <transcript> <achieved> <cleared>
#
# the verdict of the goal-record canary. the auto-handoff mod reads
# a session's /goal from the transcript's latest goal record, with a host
# script and patterns that this checker takes from the mod's register.ts, so
# it checks the shipped text, not a copy. it passes when:
#   - every row before the last is whole JSON (a last row still being
#     written is skipped);
#   - every goal record has a shape the mod knows (GOAL_SHAPES);
#   - every row that names the goal_status type is a goal record: one that
#     names it elsewhere means the format moved (the mod skips a row that
#     holds it nested, and reads any other as a shape it does not know; a
#     canary run should hold neither);
#   - at each goal record, the mod's script, run on the transcript up to that
#     row, and read as the mod reads its rows, gives that row;
#   - the goal <achieved> was set and then met with that exact condition, and
#     the goal <cleared> was set and then cleared;
#   - at the end, the mod reads no live goal;
#   - no other session's message reached the run (bin/peer-message-rows.py):
#     it would be one more input in the run.
# exit: 0 pass; 1 fail (each failed check is printed); 2 a usage error.
import json, os, re, subprocess, sys, tempfile

# the shared transcript reader sits beside this script; python3 -I leaves
# this folder off the import path. no bytecode is written beside it.
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import transcript_rows

if len(sys.argv) != 5:
    sys.exit('usage: goal-record-check.py <register.ts> <transcript> <achieved> <cleared>')
source_path, transcript, achieved, cleared = sys.argv[1:]


def literal(text):
    return re.sub(r'\\(.)', lambda m: {'n': '\n', 't': '\t'}.get(m.group(1), m.group(1)), text)


def const(source, name):
    # a `const NAME =` of single-quoted literals joined with +, on one or more lines.
    lines = source.split('\n')
    at = next((i for i, line in enumerate(lines) if line.startswith(f'const {name} =')), None)
    if at is None:
        sys.exit(f'no const {name} in the mod')
    taken = [lines[at]]
    while taken[-1].rstrip().endswith(('=', '+')):
        at += 1
        taken.append(lines[at])
    return ''.join(literal(each) for each in re.findall(r"'((?:[^'\\]|\\.)*)'", '\n'.join(taken).split('=', 1)[1]))


source = open(source_path, encoding='utf-8').read()
script = const(source, 'LAST_GOAL_RECORD')
goal_type = const(source, 'GOAL_TYPE')
block = re.search(r'const GOAL_SHAPES[^\n]*\n((?:.*\n)*?)\]\)', source)
if block is None:
    sys.exit('no GOAL_SHAPES in the mod')
shapes = set(re.findall(r"'([^']*)'", block.group(1)))

checks = []


def check(name, ok, detail=''):
    checks.append((name, ok, detail))


def is_record(row):
    # a goal record: an attachment of the goal_status type, at the row's top.
    held = row.get('attachment')
    return isinstance(held, dict) and held.get('type') == 'goal_status'


def is_nested(text):
    # the mod's isNestedRow: no attachment at the row's top, by its type or
    # by an attachment object; a row that does not read is not skipped.
    try:
        row = json.loads(text)
    except ValueError:
        return False
    if not isinstance(row, dict):
        return False
    return row.get('type') != 'attachment' and not isinstance(row.get('attachment'), dict)


def latest(path):
    # the mod's own read: /bin/sh -c <script> sh <file> <type pattern>, which
    # prints the last rows that name the type; then, as the mod's liveGoal,
    # the newest row that is not nested. '' for none.
    done = subprocess.run(['/bin/sh', '-c', script, 'sh', path, goal_type], capture_output=True, text=True)
    rows = [line for line in done.stdout.split('\n') if line.strip()]
    return done.returncode, next((line for line in reversed(rows) if not is_nested(line)), '')


def reading(row):
    # the mod's goalRecord: None for a shape it does not know.
    held = json.loads(row).get('attachment')
    if not isinstance(held, dict) or held.get('type') != 'goal_status':
        return None
    if not isinstance(held.get('met'), bool) or not isinstance(held.get('condition'), str):
        return None
    if 'sentinel' in held and held['sentinel'] is not True:
        return None
    if ' '.join(sorted(held)) not in shapes:
        return None
    return held


if not os.path.isfile(transcript):
    check('the transcript exists', False, transcript)
else:
    # the canary reads the transcript while the session may still be writing
    # its last row: bin/transcript_rows.py skips a last row that does not
    # parse (a row that is JSON but not an object counts as one that does
    # not parse), and names a broken row before it, which fails the run
    # (skipping it could hide a goal record).
    read, broken = transcript_rows.read(transcript)
    check('every row before the last is whole JSON', not broken, 'rows ' + ', '.join(map(str, broken)))
    rows = [text for _, text, _ in read]
    records = [i for i, (_, _, row) in enumerate(read) if is_record(row)]
    check('the transcript holds goal records', len(records) > 0)
    moved = [str(n) for n, text, row in read if goal_type in text and not is_record(row)]
    check('every row naming the goal_status type is a goal record', not moved, 'rows ' + ', '.join(moved))
    held = []
    with tempfile.TemporaryDirectory() as work:
        for i in records:
            prefix = os.path.join(work, 'prefix.jsonl')
            with open(prefix, 'w', encoding='utf-8') as out:
                out.write('\n'.join(rows[:i + 1]) + '\n')
            code, last = latest(prefix)
            ok = code == 0 and last == rows[i]
            check(f'row {i + 1}: the script reads it as the latest record', ok, f'exit {code}' if code else '')
            record = reading(rows[i]) if ok else None
            check(f'row {i + 1}: a shape the mod knows', record is not None, ' '.join(sorted(json.loads(rows[i]).get('attachment', {}))))
            if record is not None:
                held.append(record)
        # the whole rows, so a half-written last record is not read as the latest.
        rest = os.path.join(work, 'rows.jsonl')
        with open(rest, 'w', encoding='utf-8') as out:
            out.write(''.join(row + '\n' for row in rows))
        code, last = latest(rest)
        check('the whole transcript: the script exits 0', code == 0, f'exit {code}')
        end = reading(last) if code == 0 and last else None
        # the mod's reading: met, cleared or judged impossible (failed) is no live goal.
        check('at the end, the mod reads no live goal', end is not None and (end['met'] is True or end.get('failed') is True))

    def seen(condition, test):
        return [n for n, r in enumerate(held) if r['condition'] == condition and test(r)]

    set_a = seen(achieved, lambda r: r['met'] is False and r.get('sentinel') is True)
    met_a = seen(achieved, lambda r: r['met'] is True and 'sentinel' not in r)
    set_c = seen(cleared, lambda r: r['met'] is False and r.get('sentinel') is True)
    met_c = seen(cleared, lambda r: r['met'] is True and r.get('sentinel') is True)
    check('the first goal was set with its exact condition', len(set_a) > 0)
    check('then it was met (achieved)', len(set_a) > 0 and any(n > set_a[0] for n in met_a))
    check('the second goal was set with its exact condition', len(set_c) > 0)
    check('then it was cleared', len(set_c) > 0 and any(n > set_c[0] for n in met_c))
    peers = subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'peer-message-rows.py'), transcript],
                           capture_output=True, text=True)
    check("no other session's message reached the run", peers.returncode == 0, (peers.stdout + peers.stderr).strip().replace('\n', '; '))

for name, ok, detail in checks:
    if not ok or not name.startswith('row '):
        print(('pass  ' if ok else 'FAIL  ') + name + (f' ({detail})' if detail and not ok else ''))
rows_ok = sum(1 for name, ok, _ in checks if ok and name.startswith('row '))
print(f'rows: {rows_ok} row checks passed')
sys.exit(0 if all(ok for _, ok, _ in checks) else 1)
