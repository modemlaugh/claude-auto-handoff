#!/usr/bin/env bash
# tests for what INSTALL.md, and the README's steps for the status line,
# tell a session and the operator to do. each check cuts one passage out of
# the doc by a fixed rule (a heading, a numbered step, a list item, a
# paragraph, a fenced block or a code span) and checks what the passage
# says; each is named for the place it reads. a rule that finds no passage
# fails, so a renamed heading cannot make a check pass by reading nothing.
# the search for the folders earlier versions left (Uninstall, part 3) is
# also run, cut out as a user copies it, under bash and, where it is there,
# zsh, in a stand-in home in a scratch folder: never on the real home's
# files. so are the removal and the listings of the folders the move's
# script is fetched into, in stand-in homes whose .claude is a folder and a
# link. so is each fetch a user runs (the guide's "Run the move", step 2,
# and the README's status-line steps), with stand-ins for curl and gh that
# never reach the network. INSTALL_MD and README_MD name other copies of
# the docs, for a run against an older one.
set -u
export LC_ALL=C LANG=C
# a relative INSTALL_MD or README_MD names a file from the folder the suite
# is called from, not from the repository root the next line moves to.
case "${INSTALL_MD:-}" in "" | /*) ;; *) INSTALL_MD="$PWD/$INSTALL_MD" ;; esac
case "${README_MD:-}" in "" | /*) ;; *) README_MD="$PWD/$README_MD" ;; esac
cd "$(dirname "$0")/.." || exit 1
REPO=$PWD
INSTALL_MD=${INSTALL_MD:-INSTALL.md}
README_MD=${README_MD:-README.md}
STATUSLINE=examples/statusline.sh
# the guide's source, as the README's own prompts name it, and the
# marketplace's copy of the guide, which exists once the marketplace is
# added.
URL=https://github.com/modemlaugh/claude-auto-handoff
COPY=.claude/plugins/marketplaces/claude-auto-handoff/INSTALL.md
fails=0
fail() { echo "FAIL: [$1] $2"; fails=$((fails + 1)); }
pass() { echo "PASS: [$1]"; }

# the cutting rules. each reads a document, or a part of one, on stdin.
# section <hashes> <title>: the lines under the heading "<hashes> <title>"
# (the whole title), up to the next heading of that level or a higher one.
# a line in a fenced block is never a heading.
section() {
  awk -v h="$1" -v t="$2" '
    BEGIN {lvl = length(h)}
    /^(   |  | )?(```|~~~)/ {fence = !fence; if (on) print; next}
    !fence && /^#+ / {
      match($0, /^#+/); n = RLENGTH
      if (on && n <= lvl) exit
      if (!on && n == lvl && substr($0, lvl + 2) == t) {on = 1; next}
    }
    on {print}'
}
# item <n>: numbered step <n> of a list at the left margin, with each line
# that continues it (indented, or blank), up to the next line at the margin.
item() {
  awk -v n="$1" '
    on && NF && /^[^ \t]/ {exit}
    !on && index($0, n ". ") == 1 {on = 1}
    on {print}'
}
# items: every numbered step of the first list at the left margin.
items() {
  awk '
    on && NF && /^[^ \t]/ && !/^[0-9]+\. / {exit}
    !on && /^1\. / {on = 1}
    on {print}'
}
# paragraph: the lines up to the first blank one.
paragraph() { awk '!NF {exit} {print}'; }
# bullets <indent>: each list item that starts "<indent spaces>- ", with the
# lines that continue it (indented further), one item per output line, its
# lines joined by spaces.
bullets() {
  awk -v w="$1" '
    function flush() {if (b != "") {gsub(/[ \t]+/, " ", b); sub(/^ /, "", b); print b}; b = ""}
    {match($0, /^ */); ind = RLENGTH}
    NF && ind == w && substr($0, w + 1, 2) == "- " {flush(); b = $0; on = 1; next}
    NF && ind <= w {flush(); on = 0; next}
    on && NF {b = b " " $0}
    END {flush()}'
}
# prose: the lines outside fenced blocks. fenced: the lines inside them,
# each block's lines without the indent of its opening fence.
prose() { awk '/^ *(```|~~~)/ {fence = !fence; next} !fence {print}'; }
fenced() {
  awk '/^ *(```|~~~)/ {if (!fence) {match($0, /^ */); ind = RLENGTH} fence = !fence; next}
    fence {print (substr($0, 1, ind) ~ /^ *$/ ? substr($0, ind + 1) : $0)}'
}
# first_block: the first fenced block's lines, as fenced gives them.
first_block() {
  awk '/^ *(```|~~~)/ {if (seen) exit; match($0, /^ */); ind = RLENGTH; seen = 1; next}
    seen {print (substr($0, 1, ind) ~ /^ *$/ ? substr($0, ind + 1) : $0)}'
}
# flat: the text on one line, each run of white space one space.
flat() { tr '\n\t' '  ' | tr -s ' ' | sed 's/^ //; s/ $//'; }
# code: each piece of code in the text, one per line: each code span of
# the prose (read with its lines joined, so a span may wrap), and each line
# of a fenced block.
code() {
  local t
  t=$(cat)
  # shellcheck disable=SC2016 # the backquotes are the Markdown's, not a command.
  printf '%s\n' "$t" | prose | flat | grep -o '`[^`]*`' | sed 's/^`//; s/`$//'
  printf '%s\n' "$t" | fenced
}
# the move script block, as a user copies it: in "Move from a link
# install", the fenced block whose first line is #!/bin/bash.
script_block() {
  section '##' 'Move from a link install' <"$INSTALL_MD" |
    awk '/^```/ {if (copying) exit; inb = !inb; first = inb; next}
      inb && first {first = 0; if ($0 == "#!/bin/bash") copying = 1}
      copying {print}'
}
sha256() { if command -v shasum >/dev/null 2>&1; then shasum -a 256 | cut -c1-64; else sha256sum | cut -c1-64; fi; }

# need <name> <text>: the rule found a passage; else the check fails.
need() { [ -n "$2" ] || { fail "$1" "the rule found no passage: a heading or a step it reads is gone"; return 1; }; }
# names_source <name> <text> [url-only]: the passage names where the guide
# is: its URL, or (unless url-only) the marketplace's copy of it.
names_source() {
  need "$1" "$2" || return
  case "$2" in
    *"$URL"*) pass "$1" ;;
    *"$COPY"*) if [ -z "${3:-}" ]; then pass "$1"; else fail "$1" "names the marketplace's copy of the guide, which is not there at this step, and not its URL: $2"; fi ;;
    *) fail "$1" "sends a session to the guide and does not say where the guide is ($URL${3:+, the only source at this step}): $2" ;;
  esac
}

for f in "$INSTALL_MD" "$README_MD" "$STATUSLINE"; do
  [ -f "$f" ] || { echo "FAIL: no file $f"; exit 1; }
done
RUN_MOVE=$(section '##' 'Move from a link install' <"$INSTALL_MD" | section '###' 'Run the move')
STEP2=$(printf '%s\n' "$RUN_MOVE" | item 2)
STEP3=$(printf '%s\n' "$RUN_MOVE" | item 3)

# --- Update follows the release branch, including installs whose old
# declaration otherwise keeps them on the marketplace clone's branch.
UPDATE_LINK=$(section '###' 'Update a link install' <"$INSTALL_MD")
UPDATE_MARKET=$(section '###' 'Update a marketplace install' <"$INSTALL_MD")
update_has() {
  if need "$1" "$2"; then
    if printf '%s\n' "$2" | flat | grep -Fq -- "$3"; then pass "$1"
    else fail "$1" "missing release rule: $3"; fi
  fi
}
update_has 'update: link branch checked before fetch' "$(printf '%s\n' "$UPDATE_LINK" | item 1)" 'branch --show-current'
# shellcheck disable=SC2016 # the backquotes are literal Markdown.
update_has 'update: link requires stable' "$(printf '%s\n' "$UPDATE_LINK" | item 1)" 'must print `stable`'
update_has 'update: other link branches offered the move' "$(printf '%s\n' "$UPDATE_LINK" | item 1)" 'Run the move'
update_has 'update: link fetches stable explicitly' "$UPDATE_LINK" 'fetch origin stable'
update_has 'update: link pulls stable explicitly' "$UPDATE_LINK" 'pull --ff-only origin stable'
update_has 'update: marketplace fetches stable even in a shallow main clone' "$UPDATE_MARKET" 'fetch --depth 1 origin stable'
update_has 'update: marketplace reads the fetched release changelog' "$UPDATE_MARKET" 'show FETCH_HEAD:CHANGELOG.md'
update_has 'update: marketplace reads install declarations' "$UPDATE_MARKET" 'installed_plugins.json'
update_has 'update: marketplace detects old declaration' "$(printf '%s\n' "$UPDATE_MARKET" | item 1)" 'relativeSource'
update_has 'update: no-new-version stop allows migration' "$(printf '%s\n' "$UPDATE_MARKET" | item 3)" 'no reinstall is needed'
update_has 'update: old declaration uninstalled at same scope' "$(printf '%s\n' "$UPDATE_MARKET" | item 4)" 'claude plugin uninstall auto-handoff@claude-auto-handoff --scope <scope>'
update_has 'update: old declaration installed at same scope' "$(printf '%s\n' "$UPDATE_MARKET" | item 4)" 'claude plugin install auto-handoff@claude-auto-handoff --scope <scope>'
update_has 'update: migration verifies external source' "$(printf '%s\n' "$UPDATE_MARKET" | item 4)" 'sourceIsExternal'
# shellcheck disable=SC2016 # the backquotes are literal Markdown.
update_has 'update: final check uses stable' "$UPDATE_MARKET" 'newest version in the fetched `stable` changelog'

# the rules themselves, not only their words. A plugin installs from
# `stable`, and a clone's working copy can be on `main`, whose changelog
# can name a version no release carries yet.
# reads_stable <name> <text> <git prefix>: the text names no working copy's
# CHANGELOG.md (a path that ends in /CHANGELOG.md, in its prose or its
# code), and among its pieces of code a fetch of `stable` by <git prefix>
# comes before the read of the fetched changelog by the same prefix. No
# piece of code names a changelog in any other way (HEAD's, a working copy's
# by cat, a path without the slash): each is exactly that read.
reads_stable() {
  local pieces f s
  need "$1" "$2" || return
  if printf '%s\n' "$2" | flat | grep -q '/CHANGELOG\.md'; then
    fail "$1" "reads a working copy's changelog, which can be main's: $(printf '%s\n' "$2" | flat | grep -o '[^ ]*/CHANGELOG\.md[^ ]*' | head -n 1)"
    return
  fi
  pieces=$(printf '%s\n' "$2" | code)
  s=$(printf '%s\n' "$pieces" | grep -i 'changelog' | grep -vxF -- "$3 show FETCH_HEAD:CHANGELOG.md" | head -n 1)
  if [ -n "$s" ]; then
    fail "$1" "a piece of code names a changelog and is not '$3 show FETCH_HEAD:CHANGELOG.md': $s"
    return
  fi
  f=$(printf '%s\n' "$pieces" | grep -nF -- "$3 fetch " | grep -E 'origin stable$' | head -n 1 | cut -d: -f1)
  s=$(printf '%s\n' "$pieces" | grep -nxF -- "$3 show FETCH_HEAD:CHANGELOG.md" | head -n 1 | cut -d: -f1)
  if [ -z "$f" ] || [ -z "$s" ]; then fail "$1" "no fetch of stable with '$3' followed by its read of FETCH_HEAD:CHANGELOG.md"
  elif [ "$f" -lt "$s" ]; then pass "$1"
  else fail "$1" "reads FETCH_HEAD:CHANGELOG.md before it fetches stable"; fi
}
MARKET_CLONE='git -C ~/.claude/plugins/marketplaces/claude-auto-handoff'
reads_stable 'install: the check reads the changelog from stable' \
  "$(section '##' 'Install' <"$INSTALL_MD" | section '###' 'Marketplace install' | item 1)" "$MARKET_CLONE"
reads_stable 'update: marketplace step 3 reads the changelog from stable' "$(printf '%s\n' "$UPDATE_MARKET" | item 3)" "$MARKET_CLONE"
reads_stable 'update: link reads the changelog from stable' "$UPDATE_LINK" 'git -C <clone>'
# the link update's step 1 names one branch that may go on: `stable`. Each
# code span in its "must print" sentence is a branch that may.
p='update: link step 1 lets only stable go on'
s=$(printf '%s\n' "$UPDATE_LINK" | item 1 | flat | grep -o 'must print [^.]*\.' | head -n 1)
if need "$p" "$s"; then
  # shellcheck disable=SC2016 # the backquotes are the Markdown's, not a command.
  b=$(printf '%s\n' "$s" | grep -o '`[^`]*`' | tr '\n' ' ')
  # shellcheck disable=SC2016 # the backquotes are the Markdown's, not a command.
  if [ "$b" = '`stable` ' ]; then pass "$p"; else fail "$p" "lets these branches go on, not only stable: $b"; fi
fi
# the reinstall uninstalls first: an install over the old declaration would
# keep it, and the uninstall after it would remove the new install.
p='update: reinstall uninstalls before it installs'
s=$(printf '%s\n' "$UPDATE_MARKET" | item 4 | fenced)
u=$(printf '%s\n' "$s" | grep -nxF 'claude plugin uninstall auto-handoff@claude-auto-handoff --scope <scope>' | head -n 1 | cut -d: -f1)
i=$(printf '%s\n' "$s" | grep -nxF 'claude plugin install auto-handoff@claude-auto-handoff --scope <scope>' | head -n 1 | cut -d: -f1)
if [ -z "$u" ] || [ -z "$i" ]; then fail "$p" "the rule found no uninstall line and install line in step 4's blocks"
elif [ "$u" -lt "$i" ]; then pass "$p"
else fail "$p" "the install line comes before the uninstall line"; fi
# the reinstall's failure path: the paragraph of step 4 that covers an
# install that failed after the uninstall says how to restore the plugin
# (the install line again, then step 1's read) and, at the project scope,
# that the shared settings file lacks the entry until then.
p='update: reinstall failure says how to restore the plugin'
s=$(printf '%s\n' "$UPDATE_MARKET" | item 4 | prose | awk '!NF {if (b ~ /uninstall succeeded/) exit; b = ""; next} {b = b " " $0} END {if (b ~ /uninstall succeeded/) print b}' | flat)
if need "$p" "$s"; then
  miss=""
  # shellcheck disable=SC2016 # the backquotes are the Markdown's, not a command.
  for w in 'run `claude plugin install auto-handoff@claude-auto-handoff --scope <scope>` again' "step 1's \`jq\` command" \
    'At `project` scope' 'shared `.claude/settings.json`' 'lacks the entry'; do
    case "$s" in *"$w"*) ;; *) miss="$miss [$w]" ;; esac
  done
  if [ -z "$miss" ]; then pass "$p"; else fail "$p" "the failure path lacks:$miss"; fi
fi

# --- each hand-off to a new session names where the guide is. A session
# started in another folder finds a file of that folder by the bare name.
p='hand-off: INSTALL.md "Load the plugin and check it runs", step 1'
names_source "$p" "$(section '###' 'Load the plugin and check it runs' <"$INSTALL_MD" | item 1 | flat)"
p='hand-off: INSTALL.md "Run the move", step 3, its first paragraph'
names_source "$p" "$(printf '%s\n' "$STEP3" | paragraph | flat)"
# the stops of step 3 that send the operator to a session, or name a
# section of the guide to go on at, in quotes. Only one that sends the
# operator to "Check the move" comes after the move added the marketplace;
# before that, only the URL names the guide.
headings=$(grep -E '^#{2,4} ' "$INSTALL_MD" | sed -E 's/^#+ //')
k=0
while IFS= read -r b; do
  hit=""
  while IFS= read -r t; do
    case "$b" in *"\"$t\""*) hit="$hit|$t" ;; esac
  done <<<"$headings"
  if printf '%s\n' "$b" | grep -Eq '[Ss]tart a (new )?(Claude Code )?session'; then hit="$hit|a session"; fi
  [ -n "$hit" ] || continue
  k=$((k + 1))
  only=1
  case "$hit" in *'|Check the move'*) only="" ;; esac
  names_source "hand-off: INSTALL.md \"Run the move\", step 3, stop $k (${b:0:60}...)" "$b" "$only"
done <<<"$(printf '%s\n' "$STEP3" | bullets 3)"
[ "$k" -gt 0 ] || fail 'hand-off: INSTALL.md "Run the move", step 3, its stops' 'the rule found no stop that sends the operator to a session or names a section of the guide'
# the move script's own lines are read as it prints them, by the move
# suite (bin/test-install-move-script.sh), which runs it.
# the operator's later asks: each item of "Tell the operator what is set"
# that tells the operator to ask Claude to follow or run a section of the
# guide. A link install has no marketplace copy of the guide.
k=0
while IFS= read -r b; do
  printf '%s\n' "$b" | grep -Eq 'ask Claude to (follow|run) ' || continue
  k=$((k + 1))
  only=""
  case "$b" in *'link install'*) only=1 ;; esac
  names_source "hand-off: INSTALL.md \"Tell the operator what is set\", item $k that says what to ask Claude later (${b:0:60}...)" "$b" "$only"
done <<<"$(section '###' 'Tell the operator what is set' <"$INSTALL_MD" | bullets 0)"
[ "$k" -gt 0 ] || fail 'hand-off: INSTALL.md "Tell the operator what is set", its asks for later' 'the rule found no item that tells the operator to ask Claude to follow or run a section'
p='hand-off: INSTALL.md "Update a marketplace install", step 5'
names_source "$p" "$(section '###' 'Update a marketplace install' <"$INSTALL_MD" | item 5 | flat)"
# at the Uninstall's part 3, part 1 has removed the marketplace and its copy.
p='hand-off: INSTALL.md "Uninstall", part 2 "Unload the plugin"'
names_source "$p" "$(section '##' 'Uninstall' <"$INSTALL_MD" | section '###' '2. Unload the plugin' | flat)" url-only

# --- a re-run after a stop: what the guide says it does with the stores.
# After a stop at which the link store changed after the carry, the re-run
# does not keep the marketplace store as an earlier run carried it, so a
# stop that says a re-run skips the carry, or keeps the marketplace store,
# must say when it carries the link store again. It may name the link
# store by its words, or by its file name, as the guide does elsewhere.
k=0
while IFS= read -r b; do
  case "$b" in *re-run*) ;; *) continue ;; esac
  printf '%s\n' "$b" | grep -Eq 'skips the carry|keeps (that file|it as it is|the marketplace)' || continue
  k=$((k + 1))
  p="re-run: INSTALL.md \"Run the move\", step 3, stop $k that says what a re-run keeps (${b:0:60}...)"
  if printf '%s\n' "$b" | grep -Eq "link store|link install's records|records of the link install|auto-handoff_skills-dir-[[:xdigit:]]+\.json"; then pass "$p"
  else fail "$p" "says the re-run skips the carry and keeps the marketplace store, with no word of a link store written after the carry: $b"; fi
done <<<"$(printf '%s\n' "$STEP3" | bullets 3)"
[ "$k" -gt 0 ] || pass 're-run: INSTALL.md "Run the move", step 3: no stop says a re-run keeps the marketplace store as it is'

# --- the scope of an install. "One project only" is the local scope (for
# the operator, in that project); the project scope writes the project's
# shared, checked-in .claude/settings.json for every collaborator.
TAB=$'\t'
# units: the text's paragraphs, one per line, each with its lines joined;
# a fenced block belongs to the paragraph before it (its lead-in), after a
# tab, its lines joined too.
units() {
  awk '
    function sp(s) {gsub(/[ \t]+/, " ", s); sub(/^ /, "", s); sub(/ $/, "", s); return s}
    function flush() {if (p != "" || b != "") {u = sp(p); if (b != "") u = u "\t" sp(b); print u}; p = ""; b = ""; gap = 0}
    /^ *(```|~~~)/ {if (fence) {fence = 0; flush()} else {fence = 1; gap = 0}; next}
    fence {b = b " " $0; next}
    !NF {gap = 1; next}
    {if (gap) flush(); p = p " " $0}
    END {flush()}'
}
# project_file: the text names a project's own .claude/settings.json (not
# the one in ~/.claude). project_scope: it names the project scope or the
# repository's collaborators.
project_file() { grep -Eq '(^|[^/~[:alnum:]_.-])\.claude/settings\.json'; }
# shellcheck disable=SC2016 # the backquotes are the Markdown's, not a command.
project_scope() { grep -Eiq 'project scope|`project` scope|scope project|collaborator'; }
# project_scope_named <name> <text>: each paragraph that holds
# --scope project, in its prose or in a block it leads in to, names the
# collaborators or their shared .claude/settings.json.
project_scope_named() {
  local s bad=""
  need "$1" "$2" || return
  while IFS= read -r s; do
    case "$s" in *'--scope project'*) ;; *) continue ;; esac
    printf '%s\n' "${s%%"$TAB"*}" | grep -Eq 'collaborator' && continue
    printf '%s\n' "${s%%"$TAB"*}" | project_file && continue
    bad="$bad [$s]"
  done <<<"$(printf '%s\n' "$2" | units)"
  if [ -z "$bad" ]; then pass "$1"; else fail "$1" "offers --scope project with no word that it installs for the repository's collaborators, in their shared .claude/settings.json:$bad"; fi
}
STEP=$(section '###' 'Marketplace install' <"$INSTALL_MD" | item 1)
p='scope: INSTALL.md "Marketplace install", step 1, offers the local scope for one project'
need "$p" "$STEP" && case "$STEP" in
  *'--scope local'*) pass "$p" ;;
  *) fail "$p" "offers no --scope local, so an install for one project goes to another scope: $(printf '%s\n' "$STEP" | prose | flat)" ;;
esac
# each clause (a sentence, or a part of one between semicolons) that holds
# an install for one project and the project scope also names the local
# scope; a clause that leads in to a block is read with the block. A clause
# may name the local scope in words, and leave the flag to another.
p='scope: INSTALL.md "Marketplace install", step 1, maps one project only to the local scope'
if need "$p" "$STEP"; then
  k=0; bad=""
  while IFS= read -r s; do
    blk=""
    case "$s" in *"$TAB"*) blk=${s#*"$TAB"}; s=${s%%"$TAB"*} ;; esac
    clauses=$(printf '%s\n' "$s" | awk '{gsub(/\. /, ".\n"); gsub(/; /, ";\n"); print}')
    last=$(printf '%s\n' "$clauses" | tail -n 1)
    while IFS= read -r c; do
      [ "$c" = "$last" ] && c="$c $blk"
      printf '%s\n' "$c" | grep -Eq '(one|a single) project|project only' || continue
      k=$((k + 1))
      # shellcheck disable=SC2016 # the backquotes are the Markdown's, not a command.
      printf '%s\n' "$c" | grep -Eiq -- '--scope project|project scope|`project` scope' || continue
      # shellcheck disable=SC2016 # the backquotes are the Markdown's, not a command.
      printf '%s\n' "$c" | grep -Eiq -- '--scope local|local scope|`local` scope' || bad="$bad [$c]"
    done <<<"$clauses"
  done <<<"$(printf '%s\n' "$STEP" | units)"
  if [ "$k" = 0 ]; then fail "$p" "says nothing of an install for one project only"
  elif [ -z "$bad" ]; then pass "$p"
  else fail "$p" "an install for one project only goes to the project scope here, with no word of the local scope:$bad"; fi
fi
project_scope_named 'scope: INSTALL.md "Marketplace install", step 1, the project scope only for the collaborators' "$STEP"
project_scope_named 'scope: INSTALL.md "Update a marketplace install", step 4' "$(section '###' 'Update a marketplace install' <"$INSTALL_MD" | item 4)"
project_scope_named 'scope: INSTALL.md "Uninstall", part 1, a marketplace install' "$(section '##' 'Uninstall' <"$INSTALL_MD" | section '###' '1. Remove the installs' | awk '/^\*\*A marketplace install:\*\*/ {on = 1} on')"
# the install's report: an item names the project's shared
# .claude/settings.json with the project scope, and an item that says the
# plugin writes nothing in a project names that file itself, or qualifies
# the claim (apart from, beyond, besides, other than, except).
p='scope: INSTALL.md "Tell the operator what is set", the settings file a project install writes'
STEP=$(section '###' 'Tell the operator what is set' <"$INSTALL_MD")
if need "$p" "$STEP"; then
  named=""; bad=""
  while IFS= read -r b; do
    if printf '%s\n' "$b" | project_file && printf '%s\n' "$b" | project_scope; then named=1
    elif printf '%s\n' "$b" | grep -Eq 'writes (nothing|no files?)[^.]* in a project' &&
      ! printf '%s\n' "$b" | grep -Eiq 'apart from|aside from|beyond|besides|other than|except'; then bad="$bad [$b]"; fi
  done <<<"$(printf '%s\n' "$STEP" | bullets 0)"
  if [ -z "$named" ]; then fail "$p" "names in no item the project's shared .claude/settings.json that a project-scope install writes"
  elif [ -n "$bad" ]; then fail "$p" "says the plugin writes nothing in a project, in an item that neither names the shared .claude/settings.json a project-scope install writes nor qualifies the claim:$bad"
  else pass "$p"; fi
fi
p='scope: INSTALL.md "Uninstall", part 3, step 4, the settings files of a project or local install'
STEP=$(section '##' 'Uninstall' <"$INSTALL_MD" | section '###' '3. Remove what the installs leave' | item 4)
need "$p" "$STEP" && case "$STEP" in
  *'.claude/settings.json'*'.claude/settings.local.json'* | *'.claude/settings.local.json'*'.claude/settings.json'*) pass "$p" ;;
  *) fail "$p" "does not look in both of a project's settings files, .claude/settings.json and .claude/settings.local.json" ;;
esac

# --- the move script's folder: one that only the operator's account can
# write, under the home. A folder from mktemp's default is in TMPDIR, or in
# /tmp where TMPDIR is unset (Linux): once it is gone, another account can
# make it again, with its own script, before a run or a re-run.
# home_path <word>: the word, its quotes dropped, starts in the home.
home_path() {
  local w=${1//\"/}
  w=${w//\'/}
  # shellcheck disable=SC2016,SC2088 # the doc's words, as written: none is expanded.
  case "$w" in '~/'* | '$HOME' | '$HOME/'* | '${HOME}'* | '${CLAUDE_CONFIG_DIR:-$HOME'* | '${CLAUDE_CONFIG_DIR:-~'*) return 0 ;; esac
  return 1
}
# mktemp_calls: each mktemp command in the code on stdin, up to the end of
# its command (; & | ) or the end of the piece).
mktemp_calls() { grep -oE '(^|[^[:alnum:]_-])mktemp([^;&|)]*)' | sed -E 's/^[^m]*mktemp/mktemp/'; }
# mktemp_home <call>: the folder the call makes is in the home: its -p or
# --tmpdir folder is, or, with neither (nor -t, which names a template in
# TMPDIR), its template is.
mktemp_home() {
  local dir="" template="" t=0 w next=""
  # the call's words, split as the shell splits them, with no glob expanded.
  set -f
  # shellcheck disable=SC2086
  set -- $1
  set +f
  shift
  for w in "$@"; do
    if [ -n "$next" ]; then dir=$w; next=""; continue; fi
    case "$w" in
      -p | --tmpdir) next=1 ;;
      -p?*) dir=${w#-p} ;;
      --tmpdir=*) dir=${w#--tmpdir=} ;;
      -t) t=1 ;;
      -*) ;;
      *) template=$w ;;
    esac
  done
  if [ -n "$dir" ]; then home_path "$dir"; return; fi
  [ "$t" = 0 ] && [ -n "$template" ] && home_path "$template"
}
# "Run the move" without the script block: its prose and any other block.
RUN_MOVE_TEXT=$(printf '%s\n' "$RUN_MOVE" | awk '
  skip {if (/^```/) skip = 0; next}
  /^```/ && !open {open = 1; held = $0; next}
  open == 1 {open = 2; if ($0 == "#!/bin/bash") {skip = 1; open = 0; next} print held}
  /^```/ && open == 2 {open = 0}
  {print}')
p='move-folder: INSTALL.md "Run the move", each mktemp call (steps 2 and 3, and the stops)'
need "$p" "$RUN_MOVE_TEXT"
k=0; bad=""
while IFS= read -r c; do
  [ -n "$c" ] || continue
  k=$((k + 1))
  mktemp_home "$c" || bad="$bad [$c]"
done <<<"$(printf '%s\n' "$RUN_MOVE_TEXT" | code | mktemp_calls)"
if [ -z "$bad" ]; then pass "$p ($k found)"; else fail "$p" "makes the script's folder outside the operator's home, where TMPDIR or /tmp puts it:$bad"; fi
p='move-folder: INSTALL.md "Run the move", step 2, puts the script in a folder in the home'
if need "$p" "$STEP2"; then
  ok=""
  while IFS= read -r c; do [ -n "$c" ] && mktemp_home "$c" && ok=1; done <<<"$(printf '%s\n' "$STEP2" | code | mktemp_calls)"
  while IFS= read -r w; do
    w=${w%[.,;:)]}
    case "$w" in *.sh | *.sh\" | *.sh\') home_path "$w" && ok=1 ;; esac
  done <<<"$(printf '%s\n' "$STEP2" | code | tr ' ' '\n')"
  if [ -n "$ok" ]; then pass "$p"; else fail "$p" "names no folder in the home for the script: neither a mktemp call there nor a path there to it ($(printf '%s\n' "$STEP2" | code | flat))"; fi
fi

# --- the scripts that run outside every permission prompt reach the
# operator as their bytes: the session gets each by a command that writes
# them as they are, and checks its SHA-256, instead of writing it out from
# the text it read and comparing that with itself.
# has_fetch: the code on stdin holds a command that writes a file's bytes:
# curl, wget, gh or git. has_sha: it holds a SHA-256 command.
has_fetch() { grep -Eq '(^|[[:space:]|;&(])(curl|wget|gh|git)[[:space:]]'; }
has_sha() { grep -Eq 'shasum -a 256|sha256sum|openssl (dgst -sha256|sha256)'; }
# fetches <name> <text>: the text's code holds a command that writes a
# file's bytes.
fetches() {
  need "$1" "$2" || return
  if printf '%s\n' "$2" | code | has_fetch; then pass "$1"
  else fail "$1" "gets the file by no command that writes its bytes (curl, wget, gh or git); its code: $(printf '%s\n' "$2" | code | flat)"; fi
}
# digests <name> <text>: the text's code holds a SHA-256 command, and its
# output is compared with a digest: one the text carries (64 hex digits),
# or a digest file the command checks (-c, --check).
digests() {
  need "$1" "$2" || return
  if ! printf '%s\n' "$2" | code | has_sha; then
    fail "$1" "checks the file by no SHA-256 command, so its only check compares the session's copy with itself"
  elif printf '%s\n' "$2" | grep -Eq '(^|[^[:xdigit:]])[[:xdigit:]]{64}([^[:xdigit:]]|$)' ||
    printf '%s\n' "$2" | code | grep -Eq '(shasum -a 256|sha256sum)( [^;&|]*)? (-c|--check)( |$)'; then pass "$1"
  else fail "$1" "runs a SHA-256 command but compares its output with no digest, so its only check compares the session's copy with itself"; fi
}
# digest_matches <name> <text> <digest> <what>: each SHA-256 digest the
# text carries (64 hex digits) is <digest>, the SHA-256 of <what>.
digest_matches() {
  local want=$3 got k=0 bad=""
  while IFS= read -r got; do
    [ -n "$got" ] || continue
    k=$((k + 1))
    [ "$got" = "$want" ] || bad="$bad $got"
  done <<<"$(printf '%s\n' "$2" | grep -oE '(^|[^[:xdigit:]])[[:xdigit:]]{64}([^[:xdigit:]]|$)' | grep -oE '[[:xdigit:]]{64}' | tr 'A-F' 'a-f')"
  if [ -z "$bad" ]; then pass "$1 ($k found)"; else fail "$1" "carries a digest that is not the SHA-256 of $4 ($want):$bad"; fi
}
fetches 'exact-copy: INSTALL.md "Run the move", step 2, gets the move script by a command' "$STEP2"
digests 'exact-copy: INSTALL.md "Run the move", step 2, checks the move script by its SHA-256 against a digest' "$STEP2"
p='exact-copy: INSTALL.md "Run the move", each digest it carries'
if [ -n "$(script_block | head -n 1)" ]; then
  digest_matches "$p" "$RUN_MOVE_TEXT" "$(script_block | sha256)" 'the move script block, as a user copies it'
else
  fail "$p" 'the rule found no move script block'
fi
DOT=$(section '###' 'A status line with the dot' <"$README_MD")
DOT_ITEMS=$(printf '%s\n' "$DOT" | items)
# fetch_checked <n>: step <n> of the steps gets the example by a command and
# runs a SHA-256 command on it.
fetch_checked() {
  local t
  t=$(printf '%s\n' "$DOT_ITEMS" | item "$1" | code)
  [ -n "$t" ] && printf '%s\n' "$t" | has_fetch && printf '%s\n' "$t" | has_sha
}
# fetched_paths: each file that a step fetch_checked passes writes, one per
# line: the path after -o or --output in its code, up to a URL, the end of
# the command or of the piece, its quotes dropped.
fetched_paths() {
  local m
  for m in $(printf '%s\n' "$DOT_ITEMS" | grep -oE '^[0-9]+\. ' | tr -d '. '); do
    fetch_checked "$m" || continue
    printf '%s\n' "$DOT_ITEMS" | item "$m" | code |
      grep -oE -- '(^|[[:space:]])(-o|--output)[ =]+[^;&|]+' | sed -E 's/^[[:space:]]*(-o|--output)[ =]+//; s/ +https?:\/\/.*//; s/ +$//' | tr -d "\"'"
  done
}
FETCHED=$(fetched_paths)
# each step that puts the example's text in a file of the operator's: one
# that adds its block (it sets `$dot`) or writes `statusline.sh`. Each gets
# the example by a command and checks its SHA-256 itself, or names a step
# that does, by its number or by the path that step writes.
k=0
for n in $(printf '%s\n' "$DOT_ITEMS" | grep -oE '^[0-9]+\. ' | tr -d '. '); do
  t=$(printf '%s\n' "$DOT_ITEMS" | item "$n")
  # shellcheck disable=SC2016 # $dot is the doc's word, not expanded.
  printf '%s\n' "$t" | code | grep -qxF -e '$dot' -e 'statusline.sh' || continue
  k=$((k + 1))
  p="exact-copy: README.md \"A status line with the dot\", step $n, which puts the example's text in a file, gets it by a command and checks its SHA-256"
  ok=""
  fetch_checked "$n" && ok=1
  for m in $(printf '%s\n' "$t" | flat | grep -oE '[Ss]tep [0-9]+' | grep -oE '[0-9]+'); do
    [ "$m" != "$n" ] && fetch_checked "$m" && ok=1
  done
  while IFS= read -r f; do
    case "$f" in "" | -) continue ;; esac
    case "$(printf '%s\n' "$t" | flat)" in *"$f"*) ok=1 ;; esac
  done <<<"$FETCHED"
  if [ -n "$ok" ]; then pass "$p"; else fail "$p" "puts the example's text in a file, and neither it nor a step it names (by its number, or by the path the step writes) gets the example by a command (curl, wget, gh or git) and runs a SHA-256 command on it: $(printf '%s\n' "$t" | flat)"; fi
done
[ "$k" -gt 0 ] || fail 'exact-copy: README.md "A status line with the dot", the steps that put the example in a file' 'the rule found no step that adds the example'"'"'s block or writes statusline.sh'
digests 'exact-copy: README.md "A status line with the dot", its steps check the example by its SHA-256 against a digest' "$DOT_ITEMS"
p='exact-copy: README.md "A status line with the dot", each digest it carries'
need "$p" "$DOT" && digest_matches "$p" "$DOT" "$(sha256 <"$STATUSLINE")" "$STATUSLINE"

# --- the search for the folders earlier versions left (Uninstall, part 3,
# step 3, its first fenced block), run as a user copies it. Each line it
# prints is a folder that the next step deletes on the operator's yes, so
# each must name an old state folder: an absolute path to a folder
# .claude/state/auto-handoff. A path that holds a line break is printed
# across lines, and each part reads as a folder of its own.
SEARCH=$(section '##' 'Uninstall' <"$INSTALL_MD" | section '###' '3. Remove what the installs leave' | item 3 | first_block)
p='old-folders: INSTALL.md "Uninstall", part 3, step 3, the search'
if ! need "$p" "$SEARCH"; then
  echo "fails: $fails"; exit 1
fi
# the scratch folder sits in the repository's tmp/, not in a shared
# temporary folder that another account can write. git looks for no
# repository above it (GIT_CEILING_DIRECTORIES), so a project with no .git
# of its own is in none, as it would be outside this checkout.
mkdir -p "$REPO/tmp" || exit 1
W=$(mktemp -d "$REPO/tmp/install-guide.XXXXXX") || exit 1
W=$(cd "$W" && pwd -P) || exit 1
trap 'rm -rf "$W"' EXIT
printf '%s\n' "$SEARCH" >"$W/search.sh"
NL=$'\n'
# g: git with the case's stand-in home and no system or global settings.
g() { env HOME="$H" GIT_CONFIG_NOSYSTEM=1 GIT_CEILING_DIRECTORIES="$W" git "$@"; }
# plant <case>: a stand-in home and projects for one case: a project of an
# earlier version with its old folder, a folder inside a git repository
# whose main checkout has its old folder (two lines the search must print),
# and the operator's own Documents, which it must never print.
plant() {
  C=$W/$1; H=$C/home; P=$C/projects; SESSION=$C/session
  mkdir -p "$H/Documents" "$P" "$SESSION" || return 1
  echo 'the operator'"'"'s notes' >"$H/Documents/keep.txt"
  OLD=$P/old; mkdir -p "$OLD/.claude/state/auto-handoff" || return 1
  REPO_P=$P/repo
  g init -q "$REPO_P" && mkdir -p "$REPO_P/sub" "$REPO_P/.claude/state/auto-handoff" || return 1
  WANT="$OLD/.claude/state/auto-handoff$NL$REPO_P/.claude/state/auto-handoff"
}
# search_lines <case> <shell>: the search's stdout under <shell>, from the
# case's session folder, with only the stand-in home in its environment.
search_lines() {
  (cd "$SESSION" && env -i PATH="$PATH" HOME="$H" LC_ALL=C GIT_CONFIG_NOSYSTEM=1 GIT_CEILING_DIRECTORIES="$W" "$2" "$W/search.sh" 2>"$C/stderr-${2##*/}")
}
# check_lines <name> <output>: each line names an old state folder: an
# absolute path that ends in /.claude/state/auto-handoff, and a folder
# there; and each of WANT is there (the control: the search still finds the
# real old folders).
check_lines() {
  local l bad="" missing=""
  while IFS= read -r l; do
    [ -n "$l" ] || continue
    case "$l" in /*/.claude/state/auto-handoff) [ -d "$l" ] && continue ;; esac
    bad="$bad [$(printf '%s' "$l" | cat -v)]"
  done <<<"$2"
  while IFS= read -r l; do
    case "$NL$2$NL" in *"$NL$l$NL"*) ;; *) missing="$missing [$l]" ;; esac
  done <<<"$WANT"
  if [ -z "$bad" ]; then pass "$1"; else fail "$1" "lists lines that name no old state folder:$bad"; fi
  if [ -z "$missing" ]; then pass "$1, control: lists the real old folders"; else fail "$1, control" "does not list the real old folders:$missing"; fi
}
shells="/bin/bash"
if command -v zsh >/dev/null 2>&1; then shells="$shells $(command -v zsh)"; else echo "NOTE: no zsh here: the search runs under bash only"; fi

# the git branch: a project (an archive's or a synced folder's, not a clone)
# whose .git file names a git dir with two line breaks in it. git prints
# that dir with its line breaks, and the part between them is any path the
# file's author picks: here the operator's Documents.
plant git || { echo "FAIL: the git case's stand-in could not be made"; exit 1; }
APP=$P/app; mkdir -p "$APP"
gitdir="x${NL}$H/Documents${NL}y/.git"
if mkdir -p "$APP/$gitdir" && g init -q --bare "$APP/$gitdir" && mkdir -p "$APP/${gitdir%/.git}/.claude/state/auto-handoff" &&
  printf 'gitdir: %s\n' "$gitdir" >"$APP/.git"; then :; else echo "FAIL: the planted git dir could not be made"; exit 1; fi
jq -n --arg o "$OLD" --arg r "$REPO_P/sub" --arg a "$APP" '{projects: {($o): {}, ($r): {}, ($a): {}}}' >"$H/.claude.json" || exit 1
got=$(cd "$SESSION" && g -C "$APP" rev-parse --path-format=absolute --git-common-dir 2>&1)
if [ "$(printf '%s\n' "$got" | wc -l | tr -d ' ')" != 3 ]; then
  fail 'old-folders, the git branch: the stand-in' "git ($(git --version)) does not print the planted git dir across three lines here, so this case cannot show what it tests: $got"
else
  for sh in $shells; do
    check_lines "old-folders, the git branch under ${sh##*/}: a project whose .git file names a git dir with line breaks" "$(search_lines git "$sh")"
  done
fi

# the first branch: a key of ~/.claude.json that holds two line breaks (a
# folder whose name holds them, where a session started). Read one line at
# a time, it is three projects that ~/.claude.json does not name: a folder
# of another project (with an old folder of its own, which the search may
# list) and a relative path (whose old folder sits under the folder the
# search runs in: a line that names no folder once the folder changes).
plant key || { echo "FAIL: the key case's stand-in could not be made"; exit 1; }
mkdir -p "$P/other/.claude/state/auto-handoff" "$SESSION/rel/.claude/state/auto-handoff" || exit 1
key="$P/k${NL}$P/other${NL}rel"
jq -n --arg o "$OLD" --arg r "$REPO_P/sub" --arg k "$key" '{projects: {($o): {}, ($r): {}, ($k): {}}}' >"$H/.claude.json" || exit 1
for sh in $shells; do
  check_lines "old-folders, the first branch under ${sh##*/}: a key of ~/.claude.json with line breaks" "$(search_lines key "$sh")"
done
[ -f "$W/git/home/Documents/keep.txt" ] && [ -f "$W/key/home/Documents/keep.txt" ] || fail 'old-folders' "the search changed the stand-in home's Documents"

# blocks_to <prefix>: each fenced block of the text on stdin, as fenced
# gives its lines, to its own file <prefix>-<k>.sh; prints each file's name.
blocks_to() {
  awk -v p="$1" '/^ *(```|~~~)/ {if (!fence) {match($0, /^ */); ind = RLENGTH; k++; f = p "-" k ".sh"; printf "" >f; print f} fence = !fence; next}
    fence {print (substr($0, 1, ind) ~ /^ *$/ ? substr($0, ind + 1) : $0) >f}'
}
# the search again, with a backslash and an n (two ordinary characters, no
# control character) in a path where the cases above put a line break.
# zsh's echo, the shell of a session's Bash tool on macOS, reads the two as
# a line break, so a search that prints a path with echo splits it there,
# and the part between is any path the author picks: here the operator's
# Documents. The final check of the Uninstall runs the search again: a
# block of its own that holds the search, or, where it names the search of
# step 3, that one.
FINAL=$(section '##' 'Uninstall' <"$INSTALL_MD" | awk '/^\*\*Check:\*\*/ {t = ""; on = 1} on {t = t $0 "\n"} END {printf "%s", t}')
runs="$W/search.sh${TAB}the search of step 3"
k=0
while IFS= read -r f; do
  if [ -z "$f" ] || ! grep -q 'keys\[\]' "$f"; then continue; fi
  k=$((k + 1)); runs="$runs$NL$f${TAB}the final check's own run of the search"
done <<<"$(printf '%s\n' "$FINAL" | blocks_to "$W/final-block")"
if [ "$k" = 0 ]; then
  if printf '%s\n' "$FINAL" | prose | flat | grep -Eq 'search[^.]* [Ss]teps? 3'; then
    runs="$runs$NL$W/search.sh${TAB}the final check's run of it, the search of step 3 again"
  else
    fail 'old-folders: INSTALL.md "Uninstall", the final check' "runs the search for old folders neither in a block of its own nor by naming the search of step 3: $(printf '%s\n' "$FINAL" | flat)"
  fi
fi
BS=\\
# script_lines <case> <shell> <script>: as search_lines, for <script>.
script_lines() {
  (cd "$SESSION" && env -i PATH="$PATH" HOME="$H" LC_ALL=C GIT_CONFIG_NOSYSTEM=1 GIT_CEILING_DIRECTORIES="$W" "$2" "$3" 2>"$C/stderr-${2##*/}")
}
# the git branch: a .git file names a git dir whose path holds the two
# characters twice. git prints it on one line, as it is.
plant esc-git || { echo "FAIL: the git case's stand-in could not be made"; exit 1; }
APP=$P/app; mkdir -p "$APP"
gitdir="x${BS}n$H/Documents${BS}ny/.git"
if mkdir -p "$APP/$gitdir" && g init -q --bare "$APP/$gitdir" && mkdir -p "$APP/${gitdir%/.git}/.claude/state/auto-handoff" &&
  printf 'gitdir: %s\n' "$gitdir" >"$APP/.git"; then :; else echo "FAIL: the planted git dir could not be made"; exit 1; fi
jq -n --arg o "$OLD" --arg r "$REPO_P/sub" --arg a "$APP" '{projects: {($o): {}, ($r): {}, ($a): {}}}' >"$H/.claude.json" || exit 1
got=$(cd "$SESSION" && g -C "$APP" rev-parse --path-format=absolute --git-common-dir 2>&1)
case "$got" in
  *"x${BS}n$H/Documents${BS}ny"*)
    while IFS= read -r r; do
      for sh in $shells; do
        check_lines "old-folders, the git branch under ${sh##*/}, ${r#*"$TAB"}: a .git file names a git dir that holds a backslash and an n" "$(script_lines esc-git "$sh" "${r%%"$TAB"*}")"
      done
    done <<<"$runs" ;;
  *) fail 'old-folders, the git branch, a backslash and an n: the stand-in' "git ($(git --version)) does not print the planted git dir as it is here, so this case cannot show what it tests: $got" ;;
esac
# the first branch: a key of ~/.claude.json (a folder whose name holds the
# two characters twice, where a session started), with an old folder of its
# own.
plant esc-key || { echo "FAIL: the key case's stand-in could not be made"; exit 1; }
key="$P/k${BS}n$H/Documents${BS}nz"
mkdir -p "$key/.claude/state/auto-handoff" || exit 1
jq -n --arg o "$OLD" --arg r "$REPO_P/sub" --arg k "$key" '{projects: {($o): {}, ($r): {}, ($k): {}}}' >"$H/.claude.json" || exit 1
while IFS= read -r r; do
  for sh in $shells; do
    check_lines "old-folders, the first branch under ${sh##*/}, ${r#*"$TAB"}: a key of ~/.claude.json that holds a backslash and an n" "$(script_lines esc-key "$sh" "${r%%"$TAB"*}")"
  done
done <<<"$runs"
[ -f "$W/esc-git/home/Documents/keep.txt" ] && [ -f "$W/esc-key/home/Documents/keep.txt" ] || fail 'old-folders, a backslash and an n' "the search changed the stand-in home's Documents"

# --- the folders that "Run the move", step 2, fetches the script into
# (~/.claude/auto-handoff-move.*): the removal in "Check the move", the
# Uninstall's listing of them (part 3, step 2) and the final check's look
# for them, each the code that holds that name, run as a user copies it,
# under each shell. Each runs in a stand-in home whose .claude is a folder
# of its own, and in one whose .claude is a link to a folder elsewhere (a
# configuration folder kept in another place, such as a dotfiles
# repository). Before the removal, the listing and the final check name
# the fetched folder; the removal removes it, and leaves the rest of the
# configuration folder; after it, the final check names nothing and is no
# error.
MV_REMOVAL=$(section '##' 'Move from a link install' <"$INSTALL_MD" | section '###' 'Check the move' | awk '/^\*\*Check:\*\*/ {on = 1} on' | code | grep -F 'auto-handoff-move.')
MV_LISTING=$(section '##' 'Uninstall' <"$INSTALL_MD" | section '###' '3. Remove what the installs leave' | item 2 | code | grep -F 'auto-handoff-move.')
MV_FINAL=$(printf '%s\n' "$FINAL" | fenced | grep -F 'auto-handoff-move.')
# mv_run <home> <shell> <label> <code>: the code under the shell, from the
# stand-in home, with only that home in its environment; sets out, err, rc.
mv_run() {
  printf '%s\n' "$4" >"$1.$3.sh"
  out=$(cd "$1" && env -i PATH="$PATH" HOME="$1" LC_ALL=C "$2" "$1.$3.sh" 2>"$1.$3.err")
  rc=$?
  err=$(cat "$1.$3.err")
}
# names_fetched: a line of the output on stdin names the fetched folder.
names_fetched() { sed 's:/*$::' | grep -q '/auto-handoff-move\.AbC123$'; }
p_list='moved-folders: INSTALL.md "Uninstall", part 3, step 2, the listing of the folders the script was fetched into'
p_final='moved-folders: INSTALL.md "Uninstall", the final check, its look for the folders the script was fetched into'
p_rm='moved-folders: INSTALL.md "Check the move", the removal of the folders the script was fetched into'
if need "$p_list" "$MV_LISTING" && need "$p_final" "$MV_FINAL" && need "$p_rm" "$MV_REMOVAL"; then
  for layout in link real; do
    for sh in $shells; do
      home=$W/moved-$layout-${sh##*/}/home
      if [ "$layout" = real ]; then cf=$home/.claude; how='its .claude a folder of its own (control)'
      else cf=${home%/home}/elsewhere/claude-config; how='its .claude a link to a folder elsewhere'; fi
      mkdir -p "$home" "$cf/auto-handoff-move.AbC123" "$cf/plugins" "$cf/auto-handoff" || exit 1
      [ "$layout" = real ] || ln -s "$cf" "$home/.claude" || exit 1
      echo 'the guide' >"$cf/auto-handoff-move.AbC123/INSTALL.md"
      echo 'the script' >"$cf/auto-handoff-move.AbC123/move.sh"
      echo '{}' >"$cf/settings.json"
      w="under ${sh##*/}, $how"
      mv_run "$home" "$sh" listing "$MV_LISTING"
      if printf '%s\n' "$out" | names_fetched; then pass "$p_list $w"
      else fail "$p_list $w" "does not name the fetched folder $cf/auto-handoff-move.AbC123 (exit $rc): $(printf '%s\n' "$out" | flat) | stderr: $(printf '%s\n' "$err" | flat)"; fi
      mv_run "$home" "$sh" final-before "$MV_FINAL"
      if printf '%s\n' "$out" | names_fetched; then pass "$p_final $w, before the removal"
      else fail "$p_final $w, before the removal" "does not name the fetched folder $cf/auto-handoff-move.AbC123, which is there (exit $rc): $(printf '%s\n' "$out" | flat) | stderr: $(printf '%s\n' "$err" | flat)"; fi
      mv_run "$home" "$sh" removal "$MV_REMOVAL"
      if [ -e "$cf/auto-handoff-move.AbC123" ]; then fail "$p_rm $w" "leaves the fetched folder $cf/auto-handoff-move.AbC123 (exit $rc): $(printf '%s\n' "$out" | flat) | stderr: $(printf '%s\n' "$err" | flat)"
      elif [ ! -d "$cf/plugins" ] || [ ! -d "$cf/auto-handoff" ] || [ ! -f "$cf/settings.json" ] ||
        { [ "$layout" = link ] && [ ! -L "$home/.claude" ]; }; then fail "$p_rm $w" "removes more than the fetched folder; left: $(find "$home" "$cf" -maxdepth 1 2>&1 | flat)"
      else pass "$p_rm $w"; fi
      mv_run "$home" "$sh" final-after "$MV_FINAL"
      if [ "$rc" = 0 ] && [ -z "$out" ] && [ -z "$err" ]; then pass "$p_final $w, after the removal: names nothing, no error"
      else fail "$p_final $w, after the removal" "names a folder, or is an error, where none is left (exit $rc): $(printf '%s\n' "$out" | flat) | stderr: $(printf '%s\n' "$err" | flat)"; fi
    done
  done
fi

# --- each fetch a user runs, run as the text gives it: the guide's "Run the
# move", step 2 (its block), and each step of the README's status line that
# gets the example (its fetch and its check, in order). Stand-ins for curl
# and gh come first on PATH, and never reach the network: curl serves the
# release's files from the files under test, and gh serves them as its
# contents API does. Route 1: curl serves the file, and gh fails, as it
# does for a user with no GitHub sign-in (exit 4, nothing on its stdout), so
# the run's OK can come only from curl and the raw URL. Route 2: the raw URL
# answers 404, as it does while the release repository is private (curl -f
# exits 22 and writes nothing; without -f, curl writes the error page and
# exits 0), and gh serves the file's bytes only when it is asked for the raw
# media type; else it prints the API's JSON object, as gh api does without
# that header. Each run must end in its check's OK: shasum's "<file>: OK"
# as its last line, and exit 0.
FR=$W/fetch-root; FB=$W/fetch-bin
mkdir -p "$FR/examples" "$FB" || exit 1
cp "$INSTALL_MD" "$FR/INSTALL.md" && cp "$STATUSLINE" "$FR/examples/statusline.sh" || exit 1
cat >"$FB/curl" <<'EOF'
#!/usr/bin/env bash
out="" url="" next="" fail=""
for a in "$@"; do
  if [ -n "$next" ]; then out=$a; next=""; continue; fi
  case "$a" in
    -o | --output) next=1 ;;
    --output=*) out=${a#--output=} ;;
    --fail) fail=1 ;;
    --*) ;;
    -*o) case "$a" in *f*) fail=1 ;; esac; next=1 ;;
    -*) case "$a" in *f*) fail=1 ;; esac ;;
    *) url=$a ;;
  esac
done
base=https://raw.githubusercontent.com/modemlaugh/claude-auto-handoff/main/
f=""
case "$url" in "$base"*) f=$FETCH_ROOT/${url#"$base"} ;; esac
if [ "$FETCH_ROUTE" = 2 ] || [ -z "$f" ] || [ ! -f "$f" ]; then
  [ -z "$fail" ] || { echo 'curl: (22) The requested URL returned error: 404' >&2; exit 22; }
  if [ -n "$out" ]; then echo '404: Not Found' >"$out"; else echo '404: Not Found'; fi
  exit 0
fi
if [ -n "$out" ]; then cat "$f" >"$out"; else cat "$f"; fi
EOF
cat >"$FB/gh" <<'EOF'
#!/usr/bin/env bash
if [ "$FETCH_ROUTE" = 1 ]; then
  printf 'To get started with GitHub CLI, please run:  gh auth login\n' >&2; exit 4
fi
[ "${1:-}" = api ] || { echo "gh stand-in: unexpected call: $*" >&2; exit 3; }
shift
raw="" ep="" next=""
for a in "$@"; do
  if [ -n "$next" ]; then h=$a; next=""
  else
    case "$a" in
      -H | --header) next=1; continue ;;
      --header=*) h=${a#--header=} ;;
      -H?*) h=${a#-H} ;;
      -*) continue ;;
      *) ep=$a; continue ;;
    esac
  fi
  case "$(printf '%s' "$h" | tr -d ' ' | tr 'A-Z' 'a-z')" in
    accept:application/vnd.github.raw | accept:application/vnd.github.raw+json) raw=1 ;;
  esac
done
ep=${ep#/}; ep=${ep%%\?*}
base=repos/modemlaugh/claude-auto-handoff/contents/
f=""
case "$ep" in "$base"*) f=$FETCH_ROOT/${ep#"$base"} ;; esac
if [ -z "$f" ] || [ ! -f "$f" ]; then
  echo '{"message":"Not Found","status":"404"}'; echo 'gh: Not Found (HTTP 404)' >&2; exit 1
fi
if [ -n "$raw" ]; then cat "$f"; exit 0; fi
printf '{"name":"%s","path":"%s","type":"file","encoding":"base64","content":"%s"}\n' "${f##*/}" "${ep#"$base"}" "$(base64 <"$f" | tr -d '\n')"
EOF
chmod +x "$FB/curl" "$FB/gh" || exit 1
# fetch_runs <name> <script>: the script under each shell, by each route,
# each in a stand-in home of its own; "<that folder>" in it is that home's
# .claude, written out in full.
fetch_runs() {
  local sh route home t out rc
  for sh in $shells; do
    for route in 1 2; do
      k=$((k + 1)); home=$W/fetch-home-$k
      mkdir -p "$home/.claude" || return
      t=$(cat "$2")
      printf '%s\n' "${t//<that folder>/"$home/.claude"}" >"$home.sh"
      out=$(cd "$home" && env -i PATH="$FB:$PATH" HOME="$home" LC_ALL=C FETCH_ROOT="$FR" FETCH_ROUTE="$route" "$sh" "$home.sh" 2>"$home.err")
      rc=$?
      p="$1 under ${sh##*/}, route $route ($( [ "$route" = 1 ] && echo 'curl serves the file; gh fails' || echo 'the raw URL answers 404; gh serves the file'))"
      if [ "$rc" = 0 ] && printf '%s\n' "$out" | tail -n 1 | grep -q ': OK$'; then pass "$p"
      else fail "$p" "does not end in its check's OK (exit $rc): $(printf '%s\n' "$out" | tail -n 2 | flat) | stderr: $(tail -n 3 "$home.err" | flat)"; fi
    done
  done
}
k=0
n=0
while IFS= read -r f; do
  if [ -z "$f" ] || ! has_fetch <"$f"; then continue; fi
  n=$((n + 1))
  fetch_runs "fetch: INSTALL.md \"Run the move\", step 2, its block $n" "$f"
done <<<"$(printf '%s\n' "$STEP2" | blocks_to "$W/step2-block")"
[ "$n" -gt 0 ] || fail 'fetch: INSTALL.md "Run the move", step 2' 'the rule found no block that fetches the script'
# code_as_written: as code, but each code span keeps its spaces as written
# (a digest line's two spaces among them): a line break in a span reads as
# one space, and a line's indent is not part of the text.
code_as_written() {
  local t
  t=$(cat)
  # shellcheck disable=SC2016 # the backquotes are the Markdown's, not a command.
  printf '%s\n' "$t" | prose | sed 's/^[[:space:]]*//' | tr '\n' ' ' | grep -o '`[^`]*`' | sed 's/^`//; s/`$//'
  printf '%s\n' "$t" | fenced
}
n=0
for m in $(printf '%s\n' "$DOT_ITEMS" | grep -oE '^[0-9]+\. ' | tr -d '. '); do
  fetch_checked "$m" || continue
  n=$((n + 1))
  printf '%s\n' "$DOT_ITEMS" | item "$m" | code_as_written | while IFS= read -r c; do
    if printf '%s\n' "$c" | has_fetch || printf '%s\n' "$c" | has_sha; then printf '%s\n' "$c"; fi
  done >"$W/readme-step-$m.sh"
  fetch_runs "fetch: README.md \"A status line with the dot\", step $m, its fetch and its check" "$W/readme-step-$m.sh"
done
[ "$n" -gt 0 ] || fail 'fetch: README.md "A status line with the dot"' 'the rule found no step that fetches the example and checks it'

echo "fails: $fails"
[ "$fails" = 0 ]
