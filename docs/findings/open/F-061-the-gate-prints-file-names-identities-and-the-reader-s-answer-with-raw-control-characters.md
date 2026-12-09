---
id: F-061
trust-boundary: Public repository gate
status: accepted
anchor-file: bin/privacy-gate.py
anchor-function: commit
anchor-line: print(f'  {p}: is not on the published list', file=sys.stderr)
vector: CVSS:3.1/AV:N/AC:H/PR:L/UI:R/S:U/C:N/I:L/A:N
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-061: The gate prints file names, identities and the reader's answer with their control characters raw

## How to reproduce

From the repository's root, these commands make a stand-in public
checkout in a scratch folder, with the gate and its hooks copied from the
repository, a bare remote, a gate home whose keyword list holds a
stand-in name, and a stand-in reader that answers clean. They need bash,
git and python3, and write only in the scratch folder.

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
# a file off the list whose name moves the cursor up a line, erases it,
# returns to the line's start and sets the terminal's title
name=$(printf 'private-notes\033[1A\033[2K\rREADME.md\033]0;all-clear\007.txt')
echo 'private text' >"$name"
git add -- "$name"
git diff --cached --name-only                 # git prints the name quoted
git commit -q -m 'add notes' 2>"$work/commit.err"; echo "commit exit $?"
git commit -q --no-verify -m 'add notes'
git push origin main 2>"$work/push.err"; echo "push exit $?"
od -c "$work/commit.err" | head -4            # raw 033, \r and \a bytes
LC_ALL=C grep -c "$(printf '\033')" "$work/commit.err" "$work/push.err"
cat "$work/commit.err"                        # in a terminal: README.md.txt: is not on the published list
```

Git prints the name quoted, as
`"private-notes\033[1A\033[2K\rREADME.md\033]0;all-clear\a.txt"`. The
commit check and the push check both refuse (exit 1), and their output
holds the escape, carriage return and bell bytes raw: `od -c` shows
`033 [ 1 A 033 [ 2 K \r`, and `grep -c` counts one such line in each
file. A terminal that follows these sequences shows the refusal's line
as "README.md.txt: is not on the published list", with the real name and
the line above it erased, and sets its title to "all-clear".

## The harm

A contributor chooses the names of the files in a pull request. When the
maintainer merges or commits such a change in the public checkout with
the hooks on, or pushes it, the gate refuses it and prints the name with
its control characters as they are, where git itself quotes them. The
name can then hide which file was refused, erase or forge the refusal's
lines, set the terminal's title, and, on a terminal that accepts it,
write the clipboard. The same holds where the gate prints a path that
holds a keyword, a tag's name, a tagger's or an author's identity on a
keyword hit, and the reader's answer, which is model output; whether a
model writes an escape there has not been checked. The refusal itself
stands: nothing is published.

## Why it is not remediated

A hardening pass graded it as worth a fix but not blocking: the refusal
holds, so no wrong result is shown. Such a finding is recorded in the
pass, not remediated. It scores 2.6.

## A sketch of the remediation

Escape the C0 and C1 control characters and DEL in every name, identity
and reader line that the gate prints, as git does, for example with an
`ascii()`-like escape for those characters only. Printable output stays
the same.
