---
id: F-065
trust-boundary: Status line
status: below-floor
anchor-file: examples/statusline.sh
anchor-function: -
anchor-line: c=$(git -C "$dir" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) && root=${c%/.git} || root=$dir
vector: CVSS:3.1/AV:L/AC:H/PR:L/UI:R/S:U/C:N/I:N/A:L
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-065: Another account's `.git` in a shared folder makes the example status line hang

## How to reproduce

From the repository's root, these commands run `examples/statusline.sh`
as it is, for a project folder inside a stand-in shared folder that holds
a planted `.git` whose `HEAD` is a FIFO. Git's own test switch
`GIT_TEST_ASSUME_DIFFERENT_OWNER` makes git treat the plant as another
account's; the control shows that it takes effect. They need bash, jq and
git, take about ten seconds, and write only in a scratch folder.

```sh
work=$(mktemp -d)
# git's own switch: treat every repository as another account's
export GIT_TEST_ASSUME_DIFFERENT_OWNER=1
# control: another account's .git with a regular HEAD in a shared folder
mkdir -p "$work/control/.git/objects" "$work/control/.git/refs" "$work/control/proj"
echo 'ref: refs/heads/main' >"$work/control/.git/HEAD"
git -C "$work/control/proj" rev-parse --git-common-dir 2>&1 | head -1   # detected dubious ownership
printf '{"session_id":"abc-123","workspace":{"project_dir":"%s"}}' "$work/control/proj" |
  bash examples/statusline.sh; echo "control exit $?"                    # at once, no output
# the case: the same plant with HEAD a FIFO
shared="$work/shared"
mkdir -p "$shared/.git/objects" "$shared/.git/refs" "$shared/proj"
mkfifo "$shared/.git/HEAD"
printf '{"session_id":"abc-123","workspace":{"project_dir":"%s"}}' "$shared/proj" |
  bash examples/statusline.sh & pid=$!
sleep 10
kill -0 "$pid" && echo 'still running after 10 s'
kill "$pid"; sleep 1
pgrep -fl -- "-C $shared/proj rev-parse"                                 # git, left blocked
# end the blocked git: open the FIFO for reading and writing, then close it
exec 3<>"$shared/.git/HEAD"; exec 3>&-
```

The control prints git's "detected dubious ownership" and the script
exits 0 at once with no output. With the FIFO, the script is still
running after ten seconds, and after its bash is killed, `pgrep` still
lists the `git ... rev-parse --path-format=absolute --git-common-dir`
that it started, blocked. The last line ends that git. This was shown on
macOS.

## The harm

The example status line works out the project's root with
`git -C "$dir" rev-parse`, with no time limit. For a project folder that
is not a repository, git searches the folders above it for a `.git`, and
a shared folder such as `/tmp`, or macOS's folder shared by all users,
lets any account make one there. Git opens the `HEAD` it finds before its check of whose
repository it is, and when that `HEAD` is a FIFO, the open never ends. So
another account's plant makes the operator's status line hang for every
session in a folder below it, and a caller that kills the script's shell
leaves the git process behind. Whether such processes pile up, one for
each time the status line is drawn, depends on how Claude Code ends a
status-line command, and has not been checked; nor has Linux. The same
call is in the README's status-line recipe, and in the uninstall's
search for old folders, which runs under the time limit of Claude's
shell tool. The plant also hangs the operator's own git commands in
those folders; the status line's hang comes from this script's call.

## Why it is not remediated

It scores 2.2, under the hardening pass's floor of 4.0, so it is
recorded rather than remediated. The reason for each setting of the
vector that matters:

- AV:L, PR:L: the attacker is another account on the same machine.
- AC:H: it needs the operator to work in a folder that is not a
  repository, below a shared folder where the attacker can make a `.git`.
- UI:R: the operator starts a session there, with this example as the
  status line.
- C:N, I:N: nothing is read or written.
- A:L: the status line stops, and blocked git processes may stay.

## A sketch of the remediation

Bound the git call with a time limit; stock macOS has no `timeout`, so
the script runs git in the background and ends it after a short wait.
Setting `GIT_CEILING_DIRECTORIES` alone does not close it, because the
shared folders are not fixed. A larger change is to stop working out the
root with git: the plugin would record, for each session, the root it
uses where the script can find it. That adds a file the plugin writes,
a change of mechanism that is the maintainer's decision.
