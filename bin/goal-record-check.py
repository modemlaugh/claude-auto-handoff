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
#   - at each goal record, the mod's script, run on the transcript up to that
#     row, prints that row and exits 0 (exit 4 means a row names the
#     goal_status type outside the record shape: the format moved);
#   - the goal <achieved> was set and then met with that exact condition, and
#     the goal <cleared> was set and then cleared;
#   - at the end, the mod reads no live goal;
#   - no other session's message reached the run (bin/peer-message-rows.py):
#     it would be one more input in the run.
# exit: 0 pass; 1 fail (each failed check is printed); 2 a usage error.
import json, os, re, subprocess, sys, tempfile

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
record_row = const(source, 'GOAL_RECORD_ROW')
goal_type = const(source, 'GOAL_TYPE')
block = re.search(r'const GOAL_SHAPES[^\n]*\n((?:.*\n)*?)\]\)', source)
if block is None:
    sys.exit('no GOAL_SHAPES in the mod')
shapes = set(re.findall(r"'([^']*)'", block.group(1)))

checks = []


def check(name, ok, detail=''):
    checks.append((name, ok, detail))


def latest(path):
    # the mod's own read: /bin/sh -c <script> sh <row pattern> <file> <type pattern>.
    done = subprocess.run(['/bin/sh', '-c', script, 'sh', record_row, path, goal_type], capture_output=True, text=True)
    return done.returncode, done.stdout.strip()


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
    # its last row, so a last row that does not parse is skipped, as
    # goal-path-check.py skips one. a row before it that does not parse is no
    # write in progress, and skipping it could hide a goal record, so it fails
    # the run. a blank line holds no row. a last row cut inside a character
    # reads with a replacement character.
    def parses(line):
        try:
            json.loads(line)
        except ValueError:
            return False
        return True
    lines = [line for line in open(transcript, encoding='utf-8', errors='replace').read().split('\n') if line.strip()]
    whole = [parses(line) for line in lines]
    broken = [n for n, ok in enumerate(whole[:-1], 1) if not ok]
    check('every row before the last is whole JSON', not broken, 'rows ' + ', '.join(map(str, broken)))
    rows = [line for line, ok in zip(lines, whole) if ok]
    records = [i for i, row in enumerate(rows) if record_row in row]
    check('the transcript holds goal records', len(records) > 0)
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
