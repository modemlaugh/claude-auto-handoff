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
# prints one line per row: <transcript>:<row>: <what>.
# exit: 0 none; 1 one or more; 2 a usage error or a file it cannot read.
import json, re, sys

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
    found = []
    # a live session may be writing the last row: cut inside a character, it
    # reads with a replacement character and does not parse, like any cut row.
    with open(path, encoding='utf-8', errors='replace') as lines:
        for n, line in enumerate(lines, 1):
            try:
                row = json.loads(line)
            except ValueError:
                continue
            if isinstance(row, dict):
                named = what(row)
                if named is not None:
                    found.append((n, named))
    return found


if __name__ == '__main__':
    if len(sys.argv) < 2:
        sys.exit('usage: peer-message-rows.py <transcript>...')
    hits = 0
    for path in sys.argv[1:]:
        try:
            found = rows_in(path)
        except OSError as error:
            print(f'cannot read {path}: {error.strerror}', file=sys.stderr)
            sys.exit(2)
        for n, named in found:
            print(f'{path}:{n}: {named}')
        hits += len(found)
    sys.exit(1 if hits else 0)
