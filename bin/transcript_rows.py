# the rows of a claude code transcript (.jsonl) that a live session may still
# be writing, as the live checks read them: bin/goal-path-check.py,
# bin/goal-record-check.py and bin/peer-message-rows.py import it.
#
# the rule:
#   - the last row, when it does not parse, is skipped: it is a write in
#     progress, and may be cut anywhere, even inside a character, so the file
#     is read with errors='replace' and such a row reads with a replacement
#     character;
#   - a row before the last that does not parse is no write in progress, and
#     skipping it could hide the very row a check looks for, so it is broken,
#     and the caller fails its run on it;
#   - a row that is JSON but not an object counts as one that does not parse;
#   - a blank line holds no row.
#
# a script imports it from its own folder, which `python3 -I` leaves off the
# import path, so each puts that folder there first.
import json


def parse(line):
    # the row, or None for a line that is no JSON object.
    try:
        row = json.loads(line)
    except ValueError:
        return None
    return row if isinstance(row, dict) else None


def read(path):
    # (rows, broken): rows is a list of (line, text, row), one per row that
    # parses, where line is its line number in the file (blank lines
    # counted) and text the line without its newline; broken is the line
    # numbers of the rows before the last that do not parse. raises OSError
    # for a file it cannot open.
    with open(path, encoding='utf-8', errors='replace') as lines:
        held = [(n, line.rstrip('\n')) for n, line in enumerate(lines, 1) if line.strip()]
    parsed = [(n, text, parse(text)) for n, text in held]
    broken = [n for n, _, row in parsed[:-1] if row is None]
    return [each for each in parsed if each[2] is not None], broken
