#!/usr/bin/env python3
# usage: peer-message-rows.py <transcript>...
#
# the rows of a claude code transcript that another session's message left.
# a live test case run in tmux is listed as a peer, so a message sent
# to every listed session can land in it as one more queued input, which is
# what the auto-handoff live cases measure. the live checks call this and fail
# a run it names a row of.
#
# a row counts by its own shape, never by the tag alone: the SendMessage
# tool's description quotes the tag, and every deferred-tools row carries it.
# the shapes, from real transcripts (Claude Code 2.1.29x):
#   - a queue-operation row (enqueue, remove) whose content opens with the tag;
#   - a user row whose text opens with the tag, or with "Another Claude
#     session sent a message:" and then the tag (a message delivered as a turn);
#   - a queued_command attachment whose prompt opens with the tag. its origin
#     kind, peer, does not tell: a subagent's hand-back to its own session has
#     it too, with an agent-message prompt.
# prints one line per row: <transcript>:<row>: <what>, where <row> is the
# row's line in the file.
# a live session may be writing the last row: bin/transcript_rows.py skips it
# when it does not parse. a row before it that does not parse could hide a
# peer row, so the file cannot be read: its rows are printed, then the error.
# exit: 0 none; 1 one or more; 2 a usage error or a file it cannot read.
import os, re, sys

# the shared transcript reader sits beside this script; python3 -I leaves
# this folder off the import path. no bytecode is written beside it.
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import transcript_rows

OPENS = re.compile(r'(?:Another Claude session sent a message:\s*)?<cross-session-message from=')


def text_of(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return ''.join(b.get('text', '') for b in content if isinstance(b, dict) and b.get('type') == 'text')
    return ''


def what(row):
    kind = row.get('type')
    if kind == 'queue-operation':
        if OPENS.match(str(row.get('content') or '')):
            return f"queue-operation {row.get('operation')}"
    elif kind == 'user':
        if OPENS.match(text_of((row.get('message') or {}).get('content'))):
            return 'user row'
    elif kind == 'attachment':
        held = row.get('attachment')
        if isinstance(held, dict) and held.get('type') == 'queued_command':
            if OPENS.match(str(held.get('prompt') or '')):
                return 'queued_command attachment'
    return None


def rows_in(path):
    # (found, broken): the peer rows, as (line, what), and the lines of the
    # rows before the last that do not parse.
    read, broken = transcript_rows.read(path)
    found = [(n, what(row)) for n, _, row in read]
    return [(n, named) for n, named in found if named is not None], broken


if __name__ == '__main__':
    if len(sys.argv) < 2:
        sys.exit('usage: peer-message-rows.py <transcript>...')
    hits = 0
    for path in sys.argv[1:]:
        try:
            found, broken = rows_in(path)
        except OSError as error:
            print(f'cannot read {path}: {error.strerror}', file=sys.stderr)
            sys.exit(2)
        for n, named in found:
            print(f'{path}:{n}: {named}')
        if broken:
            print(f"cannot read {path}: row {', '.join(map(str, broken))} before the last is not whole JSON", file=sys.stderr)
            sys.exit(2)
        hits += len(found)
    sys.exit(1 if hits else 0)
