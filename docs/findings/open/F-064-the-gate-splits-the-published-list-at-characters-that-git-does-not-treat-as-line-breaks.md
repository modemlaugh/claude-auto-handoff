---
id: F-064
trust-boundary: Public repository gate
status: accepted
anchor-file: bin/privacy-gate.py
anchor-function: entries
anchor-line: return [l for l in text.splitlines() if l.strip() and l != '#' and not l.startswith('# ')]
vector: CVSS:3.1/AV:N/AC:H/PR:L/UI:R/S:U/C:L/I:N/A:N
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-064: The gate splits the published list at characters that git does not treat as line breaks

## How to reproduce

From the repository's root, these commands make a stand-in public
checkout in a scratch folder, with the gate and its hooks copied from the
repository, a bare remote, a gate home whose keyword list holds a
stand-in name, and a stand-in reader that answers clean, so that they
show the gate's path check alone. They need bash, git and python3, and
write only in the scratch folder.

```sh
work=$(mktemp -d)
git init -q --bare "$work/remote.git"
git init -q -b main "$work/pub"
mkdir -p "$work/pub/bin" "$work/pub/release" "$work/gate/projects"
cp bin/privacy-gate.py "$work/pub/bin/"
cp -R git-hooks "$work/pub/git-hooks"
printf 'release/published-paths.txt\nREADME.md\nbin/privacy-gate.py\ngit-hooks/\n' \
  >"$work/pub/release/published-paths.txt"
echo 'a plugin' >"$work/pub/README.md"
printf 'acme[ -]secret\n' >"$work/gate/keywords.txt"
printf 'keywords keywords.txt\nprojects %s\n' "$work/gate/projects" >"$work/gate/gate.conf"
export PRIVACY_GATE_HOME="$work/gate" PRIVACY_GATE_STATE="$work/state"
export PRIVACY_GATE_READER="sh -c 'cat >/dev/null; echo VERDICT: CLEAN'"
cd "$work/pub"
git add -A && git commit -q -m start
git remote add origin "$work/remote.git" && git push -q origin main
git config core.hooksPath git-hooks
# control: a file under docs/ is refused, because the list does not name it
git switch -q -c control
mkdir -p docs && echo 'a note' >docs/notes.md && git add docs/notes.md
git commit -q -m 'add a note'; echo "control commit exit $?"
git reset -q --hard main
# the case: the list's README.md line gains U+001E and "docs/"
git switch -q -c case main
python3 -I -c 'import sys; p = sys.argv[1]; t = open(p).read(); open(p, "w").write(t.replace("README.md\n", "README.md\x1edocs/\n"))' \
  release/published-paths.txt
git commit -q -am 'list: wording'
git diff HEAD~1 -- release/published-paths.txt | cat -v | grep '^[-+][^-+]'   # -README.md, +README.md^^docs/
mkdir -p docs && echo 'a note' >docs/notes.md && git add docs/notes.md
git commit -q -m 'add a note'; echo "case commit exit $?"
git push -q origin case; echo "case push exit $?"
git --git-dir="$work/remote.git" show case:docs/notes.md          # the file is on the remote
git --git-dir="$work/remote.git" show case:release/published-paths.txt | grep -cx 'docs/'   # 0: no line of the list names docs/
```

The control commit is refused ("docs/notes.md: is not on the published
list", exit 1). In the case, git's diff shows one changed line,
`+README.md^^docs/`; the commit and the push exit 0, the remote holds
`docs/notes.md`, and no line of the list, split at line feeds as git
splits it, names `docs/`.

## The harm

The gate reads the published list with Python's `str.splitlines()`,
which also ends a line at a carriage return, a vertical tab, a form feed,
U+001C to U+001E, U+0085, U+2028 and U+2029. Git, its diff and a
reviewer see one line where the gate sees two. A contributor's pull
request can change a list line to `README.md`, U+001E, `docs/`: one entry
to the reviewer, two to the gate, and the second opens a whole folder. A
private file that a later change puts under that folder then passes the
gate's path check, both at the commit and at the push; the keyword scan
and the judging reader still read its content. The contributor neither
chooses nor reads the file that would leak. `bin/docs-check.py` reads
the same list with the same split.

## Why it is not remediated

A hardening pass graded it as worth a fix but not blocking: the list is
not trusted gate configuration, and the keyword scan and the reader
still judge each file's content. Such a finding is recorded in the pass,
not remediated. It scores 2.6.

## A sketch of the remediation

Split the list at line feeds only, as git and a reviewer read it, and
strip one carriage return at a line's end, so that a list saved with
Windows line ends still reads. The list as it is today reads the same.
Make the same change where `bin/docs-check.py` reads the list.
