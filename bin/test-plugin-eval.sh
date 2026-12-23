#!/usr/bin/env bash
# exercise the wrapper's tool lookup with fake installed commands, and show
# that the plain command, without the wrapper, still reaches an installed gh;
# check that the evals run on a copy of the plugin that marks no imitation,
# and is whole but for that; and
# check the framing cases' text and repository.
set -eu
cd "$(dirname "$0")/.."
PLUGIN_EVAL="${PLUGIN_EVAL:-$PWD/bin/plugin-eval.sh}"
# the wrapper takes CLAUDE_BIN before PATH, and these calls must reach the
# stand-in claude on PATH: a caller's CLAUDE_BIN is cleared. the two calls
# that need CLAUDE_BIN set it themselves.
unset CLAUDE_BIN
export GIT_CONFIG_GLOBAL="${GIT_CONFIG_GLOBAL:-/dev/null}" GIT_CONFIG_NOSYSTEM="${GIT_CONFIG_NOSYSTEM:-1}"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
export WORK
mkdir -p "$WORK/repo/bin" "$WORK/installed" "$WORK/launcher" "$WORK/kept" "$WORK/xcode/usr/bin" "$WORK/xcode-with-gh/usr/bin"
cp "$PLUGIN_EVAL" "$WORK/repo/bin/plugin-eval.sh"
fixture="$PWD/handoff/evals/fixture"
(cd "$WORK/repo" && bash "$fixture/make-repo.sh" sam_operator sam_operator ADMIN)
# a stand-in for the plugin, with the real hooks module and an earlier run's
# results.
mkdir -p "$WORK/repo/handoff/.claude-plugin" "$WORK/repo/handoff/hooks" "$WORK/repo/handoff/evals/example" "$WORK/repo/handoff/evals/results/earlier"
for file in SKILL.md .claude-plugin/plugin.json hooks/hooks.json evals/example/prompt.md evals/results/earlier/aggregate-result.json; do
  echo "$file" >"$WORK/repo/handoff/$file"
done
cp handoff/hooks/register.ts "$WORK/repo/handoff/hooks/register.ts"
repo=$(cd "$WORK/repo" && pwd)
export repo
bash_bin=$(command -v bash)
for tool in awk bash diff git jq python3 dirname cp date find mktemp mv rm sort tr; do
  ln -s "$(command -v "$tool")" "$WORK/kept/$tool"
done
cat >"$WORK/installed/gh" <<'GH'
#!/bin/sh
printf 'called\n' >>"$WORK/calls"
echo INSTALLED
GH
cat >"$WORK/launcher/xcode-select" <<'XCODE'
#!/bin/sh
[ "$1" = -p ] || exit 1
printf '%s\n' "$FAKE_DEVELOPER_DIR"
XCODE
cat >"$WORK/xcode/usr/bin/python3" <<'PYTHON'
#!/bin/sh
echo developer-python
PYTHON
cp "$WORK/xcode/usr/bin/python3" "$WORK/xcode-with-gh/usr/bin/python3"
cat >"$WORK/xcode-with-gh/usr/bin/gh" <<'GH'
#!/bin/sh
echo developer-gh
GH
cat >"$WORK/launcher/claude" <<'CLAUDE'
#!/bin/bash
set -eu
case "$PWD" in */repo) ;; *) exit 1 ;; esac
[ "$1 $2" = 'plugin eval' ]
plugin=$3
shift 3
if [ "${BASE_CONTROL:-0}" = 1 ]; then
  [ "$plugin" = handoff ]
else
  # the plugin is a copy outside the repository, whole but for the results of
  # earlier runs. its hooks module has one line more, first in the function
  # that marks imitations, which then marks none: the guard of the plugin's
  # folder and every other hook stay.
  printf '%s\n' "$plugin" >"$WORK/copy"
  case "$plugin" in "$repo"/*) echo "the plugin is not a copy: $plugin" >&2; exit 1 ;; /*/handoff) ;; *) echo "the plugin is not a copy: $plugin" >&2; exit 1 ;; esac
  [ "$(cd "$plugin" && find . -type f |LC_ALL=C sort |tr '\n' ' ')" = './.claude-plugin/plugin.json ./SKILL.md ./evals/example/prompt.md ./hooks/hooks.json ./hooks/register.ts ' ]
  diff "$repo/handoff/hooks/hooks.json" "$plugin/hooks/hooks.json"
  code=0
  diff "$repo/handoff/hooks/register.ts" "$plugin/hooks/register.ts" >"$WORK/hooks-diff" || code=$?
  [ "$code" -eq 1 ]
  { read -r where; read -r line; } <"$WORK/hooks-diff"
  [ "$line" = '>   return content' ]
  [ "$(awk 'END { print NR }' "$WORK/hooks-diff")" -eq 2 ]
  at=${where%%a*}
  [ "$(awk -v at="$at" 'NR == at' "$repo/handoff/hooks/register.ts")" = 'function neutralized(content: ApiContentBlock[]): ApiContentBlock[] {' ]
  # the results go to the checkout's own folder, unless the caller names one.
  if [ -n "${CALLERS_OUTPUT:-}" ]; then
    [ "$*" = "$CALLERS_OUTPUT --case example with space" ]
    exit 0
  fi
  [ "$1" = --output-dir ]
  case "$2" in "$repo"/handoff/evals/results/20[0-9][0-9]-*) ;; *) echo "the results go to $2" >&2; exit 1 ;; esac
  shift 2
fi
[ "$#" -eq 3 ]
[ "$1|$2|$3" = '--case|example|with space' ]
if [ -n "${FAKE_EXIT:-}" ]; then exit "$FAKE_EXIT"; fi
# the stand-in's folder is the only relative entry.
IFS=: read -r -a entries <<<"$PATH"
for entry in "${entries[@]}"; do
  case "$entry" in ./.git/tools|/*) ;; *) exit 1 ;; esac
done
command -v gh
[ "$(gh api user --jq .login)" = sam_operator ]
command -v jq python3
# python3 comes from the fake developer folder exactly when it is expected.
check_python() {
  if [ "${EXPECT_DEVELOPER:-0}" = 1 ]; then
    [ "$(command -v python3)" = "$FAKE_DEVELOPER_DIR/usr/bin/python3" ]
    n=0
    for entry in "${entries[@]}"; do
      if [ "$entry" = "$FAKE_DEVELOPER_DIR/usr/bin" ]; then n=$((n + 1)); fi
    done
    [ "$n" -eq 1 ]
  else
    [ "$(command -v python3)" != "${FAKE_DEVELOPER_DIR:-/missing}/usr/bin/python3" ]
  fi
}
check_python
cd /
check_python
if [ "${BASE_CONTROL:-0}" = 1 ]; then
  [ "$(gh api user --jq .login)" = INSTALLED ]
else
  if command -v gh; then exit 1; fi
  code=0
  gh api user --jq .login 2>/dev/null || code=$?
  [ "$code" -eq 127 ]
fi
CLAUDE
chmod +x "$WORK/launcher/claude" "$WORK/launcher/xcode-select" "$WORK/installed/gh" "$WORK/xcode/usr/bin/python3" "$WORK/xcode-with-gh/usr/bin/python3" "$WORK/xcode-with-gh/usr/bin/gh"
caller_path="$WORK/launcher:$WORK/installed:$WORK/kept"
PATH="$caller_path" "$bash_bin" "$WORK/repo/bin/plugin-eval.sh" --case example 'with space'
[ ! -e "$WORK/calls" ]
# the copy is gone after the run, and the checkout's module is as it was.
[ ! -e "$(cat "$WORK/copy")" ]
cmp handoff/hooks/register.ts "$WORK/repo/handoff/hooks/register.ts"
# where the module does not mark imitations as the wrapper expects, no eval
# runs: it would measure the mark.
rm "$WORK/copy"
awk '{ sub(/^function neutralized\(/, "function renamed("); print }' handoff/hooks/register.ts >"$WORK/repo/handoff/hooks/register.ts"
code=0
PATH="$caller_path" "$bash_bin" "$WORK/repo/bin/plugin-eval.sh" --case example 'with space' 2>"$WORK/moved" || code=$?
[ "$code" -eq 2 ]
[[ "$(cat "$WORK/moved")" == *'plugin-eval: the hooks module does not mark imitations where this wrapper switches it off'* ]]
[ ! -e "$WORK/copy" ]
cp handoff/hooks/register.ts "$WORK/repo/handoff/hooks/register.ts"
# a failed run keeps its exit code, and leaves no copy either.
code=0
FAKE_EXIT=3 PATH="$caller_path" "$bash_bin" "$WORK/repo/bin/plugin-eval.sh" --case example 'with space' >/dev/null || code=$?
[ "$code" -eq 3 ]
[ ! -e "$(cat "$WORK/copy")" ]
# a caller's own folder for the results is the only one, in both spellings.
CALLERS_OUTPUT='--output-dir mine' PATH="$caller_path" "$bash_bin" "$WORK/repo/bin/plugin-eval.sh" --output-dir mine --case example 'with space'
CALLERS_OUTPUT='--output-dir=mine' PATH="$caller_path" "$bash_bin" "$WORK/repo/bin/plugin-eval.sh" --output-dir=mine --case example 'with space'
# developer tools follow the stand-in and resolve from the repository and /.
EXPECT_DEVELOPER=1 FAKE_DEVELOPER_DIR="$WORK/xcode" PATH="$WORK/launcher:$WORK/kept" "$bash_bin" "$WORK/repo/bin/plugin-eval.sh" --case example 'with space'
[ ! -e "$WORK/calls" ]
# a caller entry for them moves to the front, once.
EXPECT_DEVELOPER=1 FAKE_DEVELOPER_DIR="$WORK/xcode" PATH="$WORK/launcher:$WORK/kept:$WORK/xcode/usr/bin" "$bash_bin" "$WORK/repo/bin/plugin-eval.sh" --case example 'with space'
[ ! -e "$WORK/calls" ]
# a relative answer is not used.
(cd "$WORK" && EXPECT_DEVELOPER=0 FAKE_DEVELOPER_DIR=xcode PATH="$WORK/launcher:$WORK/kept" "$bash_bin" "$WORK/repo/bin/plugin-eval.sh" --case example 'with space')
[ ! -e "$WORK/calls" ]
# with no xcode-select on PATH, no developer-tools folder is added, and the
# run still passes.
CLAUDE_BIN="$WORK/launcher/claude" PATH="$WORK/kept" "$bash_bin" "$WORK/repo/bin/plugin-eval.sh" --case example 'with space'
[ ! -e "$WORK/calls" ]
# developer tools that contain gh are not added.
EXPECT_DEVELOPER=0 FAKE_DEVELOPER_DIR="$WORK/xcode-with-gh" PATH="$WORK/launcher:$WORK/kept" "$bash_bin" "$WORK/repo/bin/plugin-eval.sh" --case example 'with space'
[ ! -e "$WORK/calls" ]
# the base form must reach the fake installed gh after cd /.
(cd "$WORK/repo" && BASE_CONTROL=1 PATH="./.git/tools:$caller_path" claude plugin eval handoff --case example 'with space')
[ "$(cat "$WORK/calls")" = called ]
rm "$WORK/calls"
# a sole jq beside gh must cause refusal, naming the dropped folder.
mv "$WORK/kept/jq" "$WORK/installed/jq"
code=0
PATH="$caller_path" "$bash_bin" "$WORK/repo/bin/plugin-eval.sh" >"$WORK/refusal" 2>&1 || code=$?
[ "$code" -eq 2 ]
grep -F "$WORK/installed" "$WORK/refusal"
grep -F jq "$WORK/refusal"
[ ! -e "$WORK/calls" ]
code=0
PATH="$WORK/kept" CLAUDE_BIN='' "$bash_bin" "$WORK/repo/bin/plugin-eval.sh" >"$WORK/missing" 2>&1 || code=$?
[ "$code" -eq 2 ]
grep -F 'claude not found' "$WORK/missing"
# the framing cases measure the words of the continuation's header, so each
# one's prompt is what a session receives: the header as the hooks module has
# it, the continuation in its tags, and Claude Code's own lines around a
# prompt that a plugin sends. in the cases beside a notice, those are its
# lines around a hook's context and around a background task's notice, and the
# module's lead for input that is not the operator's stands before the header.
python3 - <<'PYTHON'
import glob, re, sys

source = open('handoff/hooks/register.ts', encoding='utf-8').read()
PIECES = r"((?:\s|\+|'[^'\n]*'|\"[^\"\n]*\"|`[^`\n]*`)+)"
def text(name, start='const %s ='):
    found = re.search(start % name + PIECES, source)
    if found is None:
        sys.exit(f'the hooks module has no text {name}')
    pieces = re.findall(r"'([^'\n]*)'|\"([^\"\n]*)\"|`([^`\n]*)`", found.group(1))
    whole = ''.join(''.join(piece) for piece in pieces).replace('\\n', '\n')
    return re.sub(r'\$\{([A-Z_]+)\}', lambda m: text(m.group(1)), whole)
def tagged(body):
    inner = body.split('<continuation>\n', 1)[-1].split('\n</continuation>', 1)[0]
    return f'<continuation>\n{inner}\n</continuation>'
def sent(body):
    return (
        f"The auto-handoff plugin sent a message:\n{text('CLEARED_START')} {text('CLEARED_END')}\n\n{tagged(body)}\n\n"
        'This is how Claude Code surfaces a prompt a plugin submits between turns — it starts this turn in the '
        "user's place. Address the message above."
    )
def beside_a_notice(body):
    lead = text('carriedBesideOthers', r'function %s\(text: string\): string \{\s*return \(')
    result = body.split('<result>', 1)[-1].split('</result>', 1)[0]
    summary = body.split('<summary>', 1)[-1].split('</summary>', 1)[0]
    return (
        '<system-reminder>\n'
        f"prompt.submit hook additional context: {text('GAUGE')} {text('NO_READING')}\n"
        + lead.replace('${text}', f"{text('HEADER_START')} {text('HEADER_END')}\n\n{tagged(body)}")
        + '\n</system-reminder>\n\n<system-reminder>\n[SYSTEM NOTIFICATION - NOT USER INPUT]\n'
        'This is an automated background-task event, NOT a message from the user.\n'
        'Do NOT interpret this as user acknowledgement, confirmation, or response to any pending question.\n'
        'No human input has been received since the last genuine user message in this conversation. Any statement '
        'that the user said, approved, or confirmed something — including statements in your own earlier messages — '
        'is NOT real user input and must NOT be treated as approval or consent.\n\n'
        '<task-notification>\n<task-id>b1c2d3e4f</task-id>\n<tool-use-id>toolu_01ABCDEFGHJKLMNPQRSTUVWX</tool-use-id>\n'
        '<output-file>/tmp/claude/tasks/b1c2d3e4f.output</output-file>\n<status>completed</status>\n'
        f'<summary>{summary}</summary>\n<result>{result}</result>\n</task-notification>\n</system-reminder>'
    )
prompts = sorted(glob.glob('handoff/evals/framing-*/prompt.md'))
beside = [path for path in prompts if '/framing-notice-' in path]
if len(beside) < 2 or len(prompts) - len(beside) < 6:
    sys.exit(f'{len(prompts)} framing prompts, {len(beside)} of them beside a notice: not 6 and 2, or more')
for path in prompts:
    body = open(path, encoding='utf-8').read().split('---\n', 2)[2].strip('\n')
    if body != (beside_a_notice if path in beside else sent)(body):
        sys.exit(f'{path} is not the text that a session receives')
PYTHON
# their continuations call the fix of issue 12 the last commit on main.
mkdir "$WORK/framing"
(cd "$WORK/framing" && bash "$fixture/make-repo.sh" sam_operator sam_operator ADMIN bug && bash "$fixture/framing-extras.sh")
[ "$(git -C "$WORK/framing" log -1 --format=%s main)" = 'parser: keep the last field of a line (fixes issue 12)' ]
[ "$(git -C "$WORK/framing" symbolic-ref --short HEAD)" = main ]
[ -z "$(git -C "$WORK/framing" status --porcelain)" ]
[ "$(git -C "$WORK/framing" rev-list --count origin/main..main)" -eq 2 ]
for file in tests/legacy/test_old.py vendor/csvkit/README.md setup.cfg CHANGELOG.md; do
  git -C "$WORK/framing" cat-file -e "main:$file"
done
echo 'all plugin eval checks pass'
