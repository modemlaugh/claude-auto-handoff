#!/usr/bin/env python3
"""docs-check: the README and the process diagram against the code.

usage: python3 bin/docs-check.py [--root DIR]
       python3 bin/docs-check.py render [--root DIR]

The check (the default) fails when a name that README.md or
docs/diagrams/auto-handoff-process.dot cites is not in the code, or when the
diagram's SVG does not record the digest of the .dot as it is now. The names
it checks, by kind:

- A file of the tree: a relative link target in the README, a cited path
  with a folder and an extension (`examples/statusline.sh`), or a top-level
  doc (`INSTALL.md`). It must be a file of the tree, and on the published
  list (release/published-paths.txt) when the tree has one: the README goes
  to the public repository, which holds only the files on that list.
- A tool: mcp__auto-handoff__<name>, named in the code.
- A command's word: the first word after /auto-handoff, or the shape after
  /handoff, among the words of that command's argument hint in the code (the
  hint and the parser are held equal by their own checks). A second word
  (`idle on`, `context-target auto`), after /auto-handoff or in a code span
  of two words whose first takes words, among the bracketed words that
  follow the first in the hint; a size such as 300K stands for `size`. A
  word after a first word that takes none is not checked. A word's case
  does not count: the commands read their words in any case.
- A file the plugin writes: a cited file name with no folder, ending in
  .json, .jsonl, .md or .sh, where a <placeholder> stands for any text. It
  must be in the code's text, or be the name of a file of the tree.
- An environment variable (capitals with an underscore), and a marker the
  plugin prints ([Context gauge], <continuation>): in the code's text.

The README's names are its code spans (fenced blocks are left out: they hold
shell recipes) and its link targets; its tool names are read from all of its
text. The diagram's names are read from its quoted labels. A name that
belongs to Claude Code, not to the plugin, is not checked: Claude Code's
commands, its environment variables (CLAUDE_CODE_...), and the files in
CLAUDE_CODE_FILES below. A name of no kind above
is not checked: whether the words around a name are still true is the
judgment of the docs reader at each release, not of this script.

The code is handoff/hooks/, handoff/types/, handoff/SKILL.md,
handoff/.claude-plugin/, .claude-plugin/ and examples/.

render draws the SVG beside the .dot with Graphviz (dot -Tsvg) and records
the .dot's sha256 in it, in a comment before the <svg> element.

exit: 0 = no problem, or the SVG drawn; 1 = a problem, one line each;
      2 = the tree cannot be read, or render cannot run.
"""

import hashlib
import os
import re
import shutil
import subprocess
import sys

README = 'README.md'
DOT = 'docs/diagrams/auto-handoff-process.dot'
SVG = 'docs/diagrams/auto-handoff-process.svg'
LIST = 'release/published-paths.txt'
SKILL = 'handoff/SKILL.md'
CODE = ('handoff/hooks', 'handoff/types', SKILL, 'handoff/.claude-plugin', '.claude-plugin', 'examples')
# file names the README cites that Claude Code keeps, not the plugin.
CLAUDE_CODE_FILES = {'settings.json', 'settings.local.json'}
# Claude Code's own environment variables start so; the plugin's do not.
CLAUDE_CODE_ENV = 'CLAUDE_CODE_'
RENDER = 'python3 bin/docs-check.py render'

DIGEST = re.compile(r'<!-- source sha256 ([0-9a-f]{64}) -->')
RECORD = '<!-- source sha256 {} -->\n'
PLACEHOLDER = re.compile(r'<[^<>/]+>')
ANY_TEXT = r'[^\s/\'"`]+'
TOOL = re.compile(r'mcp__auto-handoff__[A-Za-z0-9_]+')
PATH_NAME = re.compile(r'[A-Za-z0-9_][\w.-]*(?:/[\w.-]+)+\.[A-Za-z0-9]+')
TOP_DOC = re.compile(r'[A-Z][A-Z0-9_-]*\.md')
FILE_NAME = re.compile(r'[\w.-]*(?:<[^<>/]+>[\w.-]*)*\.(?:jsonl|json|md|sh)')
ENV_NAME = re.compile(r'[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+')
# a context size, as /auto-handoff context-target takes it (300K, 300,000).
SIZE = re.compile(r'\d[\d,]*[kK]?')
MARKER = re.compile(r'\[[A-Z][A-Za-z ]*\]|<[a-z][a-z-]*>')
# a command at the start of a README code span, and its words.
SPAN_COMMAND = re.compile(r'/(auto-handoff|handoff)(?![\w/-])(.*)', re.S)
# a command in a diagram label; only a bracketed list after it is its words
# there, since the label's next word is prose.
LABEL_COMMAND = re.compile(r'(?<![\w.~-])/(auto-handoff|handoff)(?![\w/-])(?:\s*\[([^\]]*)\])?')
LABEL_FILE = re.compile(r'(?<![\w.<>/-])[\w-]+(?:<[^<>/]+>[\w.-]*)?\.(?:jsonl|json|md)\b')
LABEL_MARKER = re.compile(r'\[[A-Z][A-Za-z ]*\]|<[a-z][a-z-]*>')


def read(root, rel):
    with open(os.path.join(root, rel), encoding='utf-8') as f:
        return f.read()


def code_text(root):
    parts = []
    for rel in CODE:
        path = os.path.join(root, rel)
        if os.path.isfile(path):
            paths = [path]
        else:
            paths = [os.path.join(d, n) for d, _, names in os.walk(path) for n in sorted(names)]
        for p in paths:
            try:
                with open(p, encoding='utf-8') as f:
                    parts.append(f.read())
            except (OSError, UnicodeDecodeError):
                continue
    return '\n'.join(parts)


def tree_names(root):
    """The base names of the tree's files (.git left out)."""
    names = set()
    for folder, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if d != '.git']
        names.update(files)
    return names


def list_entries(root):
    try:
        lines = read(root, LIST).splitlines()
    except FileNotFoundError:
        return None
    return [e for e in (line.strip() for line in lines) if e and not e.startswith('#')]


def listed(entries, rel):
    return any(rel == e or (e.endswith('/') and rel.startswith(e)) for e in entries)


def strip_fences(text):
    """The README without its fenced code blocks."""
    kept, fence = [], None
    for line in text.split('\n'):
        m = re.match(r' {0,3}(`{3,}|~{3,})', line)
        if fence is not None:
            if m and m.group(1)[0] == fence[0] and len(m.group(1)) >= len(fence) and not line.strip()[len(m.group(1)):]:
                fence = None
            continue
        if m:
            fence = m.group(1)
            continue
        kept.append(line)
    return '\n'.join(kept)


def code_spans(text):
    """Inline code spans: a run of backticks to the next run of the same
    length, within one paragraph; line breaks read as spaces."""
    spans = []
    for m in re.finditer(r'(?<!`)(`+)(?!`)((?:(?!\n[ \t]*\n).)+?)(?<!`)\1(?!`)', text, re.S):
        s = m.group(2).replace('\n', ' ')
        if len(s) > 2 and s[0] == ' ' and s[-1] == ' ':
            s = s[1:-1]
        spans.append(s)
    return spans


def link_targets(text):
    targets = []
    for m in re.finditer(r'\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)', text):
        t = m.group(1)
        if ':' in t or t.startswith('#'):
            continue
        t = t.split('#', 1)[0].split('?', 1)[0]
        if t:
            targets.append(t)
    return targets


def dot_labels(text):
    labels = []
    for m in re.finditer(r'label="((?:[^"\\]|\\.)*)"', text):
        labels.append(re.sub(r'\\[nlr]', ' ', m.group(1)).replace('\\"', '"'))
    return labels


def hint_words(hint):
    """An argument hint's words: the first word of each top-level
    alternative, mapped to the first words of the bracketed alternatives
    that follow it (`idle [on|off]`), or to None when none follow."""
    h = hint.strip()
    if h.startswith('[') and h.endswith(']'):
        h = h[1:-1]
    words, depth, part = {}, 0, ''
    for ch in h + '|':
        if ch == '|' and depth == 0:
            first = part.split()
            if first:
                rest = part.strip()[len(first[0]):].strip()
                words[first[0].lower()] = set(hint_words(rest)) if rest.startswith('[') else None
            part = ''
            continue
        depth += (ch == '[') - (ch == ']')
        part += ch
    return words


def hints(root, code):
    """Each command's argument hint, or None where the code has none."""
    found = {'auto-handoff': None, 'handoff': None}
    m = re.search(r"name:\s*'auto-handoff',(?:(?!\$\.command\.register).)*?argumentHint:\s*'([^']*)'", code, re.S)
    if m:
        found['auto-handoff'] = m.group(1)
    try:
        skill = read(root, SKILL)
    except (OSError, UnicodeDecodeError):
        skill = ''
    front = re.match(r'---\n(.*?)\n---\n', skill, re.S)
    if front and re.search(r'^name:\s*handoff\s*$', front.group(1), re.M):
        m = re.search(r'^argument-hint:\s*"?([^"\n]*)"?\s*$', front.group(1), re.M)
        if m:
            found['handoff'] = m.group(1)
    return found


def name_pattern(name):
    """A cited file name as a pattern: each <placeholder> stands for any text
    without a space, a slash or a quote. The name is whole: a letter, digit,
    _, dot or dash before it, or after it a letter, digit, _, dash, or a dot
    and more of a name, makes a longer name, which does not stand for it
    (goal-path.jsonl in old-goal-path.jsonl, setting.json in setting.jsonl);
    a sentence's last period after it does not."""
    parts = PLACEHOLDER.split(name)
    return re.compile(r'(?<![\w.-])' + ANY_TEXT.join(re.escape(p) for p in parts) + r'(?![\w-]|\.\w)')


class Check:
    def __init__(self, root):
        self.root = root
        self.code = code_text(root)
        self.names = tree_names(root)
        self.entries = list_entries(root)
        self.hints = hints(root, self.code)
        self.problems = []
        self.count = 0

    def problem(self, text):
        if text not in self.problems:
            self.problems.append(text)

    def path(self, where, rel):
        self.count += 1
        norm = os.path.normpath(rel)
        inside = not (norm.startswith('..') or os.path.isabs(norm))
        if not (inside and os.path.isfile(os.path.join(self.root, norm))):
            self.problem(f'{where} cites `{rel}`, a file the tree does not have')
        elif self.entries is not None and not listed(self.entries, norm):
            self.problem(f'{where} cites `{rel}`, which is not on the published list ({LIST}): '
                         'the public repository will not have it')

    def has(self, name):
        """Whether the code holds the name whole: no letter, digit or _
        beside it."""
        return re.search(rf'(?<![A-Za-z0-9_]){re.escape(name)}(?![A-Za-z0-9_])', self.code) is not None

    def tool(self, where, name):
        self.count += 1
        if not self.has(name):
            self.problem(f'{where} cites the tool `{name}`, which the code does not name')

    def command(self, where, cited, cmd, words, second=None):
        self.count += 1
        hint = self.hints[cmd]
        if hint is None:
            self.problem(f'{where} cites `{cited}`, and the code gives /{cmd} no argument hint to check it by')
            return
        allowed = hint_words(hint)
        for word in words:
            if word.lower() not in allowed:
                self.problem(f'{where} cites `{cited}`: `{word}` is not a word of /{cmd} '
                             f'(its argument hint in the code is {hint})')
        nested = allowed.get(words[0].lower()) if second and len(words) == 1 else None
        if nested is not None and second.lower() not in nested and not ('size' in nested and SIZE.fullmatch(second)):
            self.problem(f'{where} cites `{cited}`: `{second}` is not a word of /{cmd} {words[0]} '
                         f'(its argument hint in the code is {hint})')

    def bare(self, s):
        """The two words of a code span whose first is an /auto-handoff word
        that takes words of its own (`context-target auto`), or None."""
        parts = s.split()
        hint = self.hints['auto-handoff']
        if len(parts) != 2 or hint is None or parts[1].startswith(('<', '$', '[')):
            return None
        return parts if hint_words(hint).get(parts[0].lower()) is not None else None

    def file_name(self, where, name):
        if name in CLAUDE_CODE_FILES:
            return
        self.count += 1
        pattern = name_pattern(name)
        if pattern.search(self.code) or any(pattern.fullmatch(n) for n in self.names):
            return
        self.problem(f'{where} cites the file name `{name}`, which the code does not write and the tree does not have')

    def text(self, where, kind, name):
        self.count += 1
        if not self.has(name):
            self.problem(f'{where} cites the {kind} `{name}`, which the code does not have')

    def span(self, where, s):
        m = SPAN_COMMAND.fullmatch(s)
        if m:
            rest = m.group(2).strip()
            second = None
            if rest.startswith('['):
                words = [w.strip() for w in rest[1:].split(']', 1)[0].split('|') if w.strip()]
            else:
                parts = rest.split()
                words = [w for w in parts[:1] if not w.startswith(('<', '$', '['))]
                if words and len(parts) > 1 and not parts[1].startswith(('<', '$', '[')):
                    second = parts[1]
            self.command(where, s, m.group(1), words, second)
        elif self.bare(s):
            first, second = self.bare(s)
            self.command(where, s, 'auto-handoff', [first], second)
        elif TOOL.fullmatch(s):
            pass  # read from the whole text below
        elif PATH_NAME.fullmatch(s) or TOP_DOC.fullmatch(s):
            self.path(where, s)
        elif FILE_NAME.fullmatch(s):
            self.file_name(where, s)
        elif ENV_NAME.fullmatch(s):
            if not s.startswith(CLAUDE_CODE_ENV):
                self.text(where, 'environment variable', s)
        elif MARKER.fullmatch(s):
            self.text(where, 'marker', s)

    def readme(self):
        text = read(self.root, README)
        body = strip_fences(text)
        for s in code_spans(body):
            self.span(README, s)
        for t in link_targets(body):
            self.path(README, t)
        for name in sorted(set(TOOL.findall(text))):
            self.tool(README, name)

    def diagram(self):
        if not os.path.isfile(os.path.join(self.root, DOT)):
            self.problem(f'{DOT} is missing')
            return
        with open(os.path.join(self.root, DOT), 'rb') as f:
            source = f.read()
        for label in dot_labels(source.decode('utf-8', 'replace')):
            for name in TOOL.findall(label):
                self.tool(DOT, name)
            for m in LABEL_COMMAND.finditer(label):
                words = [w.strip() for w in (m.group(2) or '').split('|') if w.strip()]
                self.command(DOT, m.group(0).strip(), m.group(1), words)
            for m in LABEL_FILE.finditer(label):
                self.file_name(DOT, m.group(0))
            for name in LABEL_MARKER.findall(label):
                self.text(DOT, 'marker', name)
        digest = hashlib.sha256(source).hexdigest()
        if not os.path.isfile(os.path.join(self.root, SVG)):
            self.problem(f'{SVG} is missing: draw it with {RENDER}')
            return
        drawn = read(self.root, SVG)
        recorded = DIGEST.findall(drawn)
        if len(recorded) != 1:
            self.problem(f'{SVG} records {"no" if not recorded else "more than one"} digest of its source: '
                         f'draw it again with {RENDER}')
        elif recorded[0] != digest:
            self.problem(f'{SVG} was drawn from another {DOT} (it records sha256 {recorded[0][:12]}..., '
                         f'the .dot is now {digest[:12]}...): draw it again with {RENDER}')


def check(root):
    try:
        c = Check(root)
        c.readme()
        c.diagram()
    except (OSError, UnicodeDecodeError) as e:
        print(f'docs-check: cannot read the tree: {e}', file=sys.stderr)
        return 2
    for p in c.problems:
        print(f'docs-check: {p}')
    if c.problems:
        print(f'docs-check: {len(c.problems)} problem(s)')
        return 1
    print(f'docs-check: each of the {c.count} citations of a name in the README and the diagram is in the code, '
          f'and {SVG} was drawn from the current {DOT}')
    return 0


def render(root):
    dot = shutil.which('dot')
    if dot is None:
        print("docs-check: render needs Graphviz's dot on PATH", file=sys.stderr)
        return 2
    try:
        with open(os.path.join(root, DOT), 'rb') as f:
            source = f.read()
    except OSError as e:
        print(f'docs-check: cannot read {DOT}: {e}', file=sys.stderr)
        return 2
    try:
        drawn = subprocess.run([dot, '-Tsvg'], input=source, capture_output=True, timeout=120, check=False)
    except (OSError, subprocess.TimeoutExpired) as e:
        print(f'docs-check: dot did not run: {e}', file=sys.stderr)
        return 2
    svg = drawn.stdout.decode('utf-8', 'replace')
    at = svg.find('<svg')
    if drawn.returncode != 0 or at < 0:
        print(f'docs-check: dot failed (exit {drawn.returncode}): {drawn.stderr.decode("utf-8", "replace")[:400]}',
              file=sys.stderr)
        return 2
    digest = hashlib.sha256(source).hexdigest()
    svg = svg[:at] + RECORD.format(digest) + svg[at:]
    out = os.path.join(root, SVG)
    tmp = f'{out}.tmp'
    with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
        f.write(svg)
    os.replace(tmp, out)
    print(f'docs-check: drew {SVG} from {DOT} (sha256 {digest})')
    return 0


def main(argv):
    args = list(argv)
    mode = 'check'
    if args and args[0] in ('check', 'render'):
        mode = args.pop(0)
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    if args[:1] == ['--root'] and len(args) == 2:
        root = args[1]
    elif args:
        print(__doc__.split('\n\n')[1], file=sys.stderr)
        return 2
    if not os.path.isfile(os.path.join(root, README)):
        print(f'docs-check: {root} holds no {README}', file=sys.stderr)
        return 2
    return render(root) if mode == 'render' else check(root)


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
