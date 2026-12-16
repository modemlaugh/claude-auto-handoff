#!/usr/bin/env bash
# the handoff skill's GitHub owner rule and its writes say what keeps each
# write on the repository that was checked, in each place the skill gives a
# command or a rule for it. the skill is text that Claude follows, and the
# module never sees a gh command, so the text is the control: each check
# reads it and requires the rule at its place.
#
# - the host: gh reads `gh repo view <url>` on the url's host, but
#   `gh api user` and `-R owner/name` on its default host (github.com when it
#   is logged in to more than one host), so the check prints the repository's
#   url (its host), reads the login on that host, and every `-R` names that
#   host.
# - the issue's number: gh takes the repository an issue url names over a
#   conflicting `-R`, with no error, so every write names the issue by its
#   number, and an issue url of another repository gets its own check.
# - this context: the check runs in the context that writes; a check that a
#   continuation, a retention hint or a summary says passed does not count.
# - the body: `gh issue edit --body-file` sets the whole body, so the body is
#   read again just before an edit, and the edit starts from that copy.
#
# each check reads the words of its own claim, together in one
# sentence and with word boundaries, so a sentence of another claim cannot
# stand in for it ("own" is not in "owner", "read" is not in "already"). each
# claim takes the plain synonyms a writer would use ("each write" or "every
# write", "does not count" or "is not a check"), not one wording.
#
# a list of words holds the wordings met so far, not every correct one: a
# correct rewording of the skill can fail a check. its FAIL line names the
# list (HOST, NUMBER_RULE, ...). add the rewording's words to that list in
# the same change as the rewording, and see that a copy of the skill with
# the claim's sentence removed still fails the check.
#
# a check that cannot fail proves nothing: each check also runs on the skill
# as it stood before these rules (the commit in BASE_REV), where each must
# fail.
#
# env: SKILL names another file to read (default: this repository's skill).
# BASE_REV is the commit whose handoff/SKILL.md every check must fail on
# (default 827aa39265b9, the v0.3.0 release, before these rules). the
# negative run is skipped when that commit is not in this clone (a shallow
# clone), unless REQUIRE_BASE_REV=1: then it fails. CI sets it, and checks
# out the whole history.

set -u
cd "$(dirname "$0")/.." || exit 1
fails=0
pub=$PWD
SKILL="${SKILL:-$pub/handoff/SKILL.md}"
BASE_REV="${BASE_REV:-827aa39265b9}"

pass() { echo "PASS: $1"; }
fail() { echo "FAIL: $1"; fails=$((fails + 1)); }
# the end of the FAIL line of a check that matches lists of words: the
# lists to widen when a correct wording fails (the header says how).
lists() { # <list name>...
  printf ' [if the wording is correct, add its words to %s in this suite, in the same change]' "$*"
}

# the lines of the skill from the first line that matches <start> to the line
# before the next that matches <stop>.
section() { # <start ERE> <stop ERE>
  awk -v a="$1" -v b="$2" 'on && $0 ~ b { exit } !on && $0 ~ a { on = 1 } on' "$SKILL"
}
owner_rule() { section '^Never post to a GitHub repository' '^1[.] '; }
step1() { section '^1[.] ' '^2[.] '; }
step2() { section '^2[.] ' '^3[.] '; }
# the owner check's own passage: the paragraph that gives its commands, the
# commands, and the paragraph after them.
check_passage() {
  awk '!on && /^Never post to a GitHub repository/ { on = 1 }
    !on { next }
    /^ *```/ { fence = !fence; if (!fence) closed = 1; print; next }
    closed && !fence && /^[[:space:]]*$/ { if (seen) exit; next }
    closed && !fence { seen = 1 }
    { print }' "$SKILL"
}

# the prose of a text, one sentence a line: a fenced code block ends a
# sentence and is dropped, the lines are joined, and a sentence ends at a
# period that whitespace follows. a period inside a code span (`.login`,
# `handoff.XXXXXX`) has no whitespace after it.
sentences() {
  awk '/^ *```/ { fence = !fence; print "."; next } !fence' |
    tr '\n\t' '  ' | tr -s ' ' |
    awk '{ gsub(/\.[[:space:]]+/, ".\n"); print }'
}
# the lines of a text's fenced code blocks.
code_lines() { awk '/^ *```/ { fence = !fence; next } fence'; }
# the gh issue view, edit and comment and gh label list commands that the
# skill shows, one a line: each line of a fenced code block and each code
# span of the prose (one that a line break splits too) that holds such a
# command with an argument. a span that names the command alone
# (`gh issue edit`) shows none.
gh_commands() {
  perl -0777 -ne '
    my @c;
    s{^ *```[^\n]*\n(.*?)^ *```[^\n]*$}{push @c, split /\n/, $1; "\n"}gmse;
    while (/(?<!`)`([^`]+)`(?!`)/g) { push @c, $1 }
    for (@c) {
      s/\s+/ /g;
      print "$1\n" if /(?:^|[\s;|&(])(gh\s+(?:issue\s+(?:view|edit|comment)|label\s+list)\s+\S.*)$/;
    }' "$SKILL"
}

# the lines of stdin that match every pattern, in turn: a Perl regular
# expression matched in any letter case; one written "case:<regex>" is
# matched as written (`-R`, not `-r`). exits 1 when no line matches.
grep_all() { # <pattern>...
  perl -e '
    my @re = map { /^case:(.*)\z/s ? qr/$1/ : qr/$_/i } @ARGV;
    @ARGV = ();
    my $n = 0;
    LINE: while (my $l = <STDIN>) {
      for my $r (@re) { next LINE unless $l =~ $r }
      print $l;
      $n++;
    }
    exit($n ? 0 : 1);' -- "$@"
}
# the lines of stdin that do not match the pattern (as grep_all reads it).
grep_not() { # <pattern>
  perl -e '
    my $p = shift;
    my $r = $p =~ /^case:(.*)\z/s ? qr/$1/ : qr/$p/i;
    @ARGV = ();
    while (my $l = <STDIN>) { print $l unless $l =~ $r }' -- "$1"
}
# some sentence of the text on stdin matches every pattern.
some_sentence() { sentences | grep_all "$@" >/dev/null; }

# the words of the claims. each is a whole word: a host is the word "host"
# or a placeholder <host>, not "--hostname" or "GH_HOST"; a URL is the word,
# not the `get-url` of git or a `.url` of jq.
HOST='(?<![-\w])hosts?\b'
HOST_NAME='[a-z0-9-]+\.[a-z0-9.-]+/'
# a placeholder for the host in a value, <host> or <hostname>, as the check
# of each command's -R reads it.
HOST_PH='<host[^>]*>'
URL='(?<![-.\w])urls?\b'
# a sentence that passes -R a value: "`-R` with ...", "-R '<host>/...'",
# "-R ghe.example.com/...". "Never write with no `-R`" and "over `-R`, with
# no error" pass none.
R_VALUE='-R`?\s+(with|as)\b|-R\s+[\x27"<$]|-R\s+[\w.-]+/'
EVERY_WRITE='\b(every|each|all|any)\b(\s+[\w-]+){0,2}\s+writes?\b'
# step 2's tie to the owner rule: "The GitHub owner rule applies to every
# repository written to".
TIE_RULE='\bowner\s+rule\b'
TIE_ALL='\b(every|each|all|any)\b(\s+[\w-]+){0,2}\s+(repositor(y|ies)|writes?)\b'
# the number rule: "by its number, never by its URL", "an issue's number,
# not its URL", or "never by its URL: by its number".
NUMBER_RULE="\\bnumbers?\\b[^.]{0,60}?\\b(never|not|rather than|instead of)\\b[^.]{0,30}?$URL|\\b(never|not|do not|don\\x27t)\\b[^.]{0,60}?${URL}[^.]{0,80}?\\bnumbers?\\b"
# gh takes an issue URL's repository over -R: the URL wins, or -R loses
# ("given a URL, gh ... ignores -R"), or gh uses the URL's repository, not
# the one -R names.
URL_OVER_R="${URL}[^.]*?\\b(over|overrides?|overriding|wins|beats|ahead of|takes precedence|precedence over|ignores?|ignoring)\\b[^.]*?(?-i:-R)\\b|(?-i:-R)\\b[^.]*?\\b(is ignored|ignored|loses|is overridden|overridden|has no effect)\\b[^.]*?$URL|\\bignores?\\b[^.]*?(?-i:-R)\\b[^.]*?$URL|${URL}(\\x27s)?\\s+repositor(y|ies)\\b[^.]{0,40}?\\b(not|rather than|instead of)\\b[^.]{0,40}?(?-i:-R)\\b"
# another repository's URL gets a check of its own.
OWN_CHECK='\b(its|their)\s+own\s+(owner\s+)?check\b|\bseparate\s+(owner\s+)?check\b|\b(needs|gets|takes|requires|needing|getting)\s+(a|an|another|its\s+own)\s+(owner\s+)?check\b|\bcheck(ed)?\s+(it|that\s+repository|its\s+owner)\b[^.]{0,30}\b(first|too|separately|as\s+well|on\s+its\s+own)\b|\bcheck(ed)?\s+separately\b|\bseparately\s+check(ed)?\b'
# the check's scope: this context (or session), the one that writes.
SCOPE='\b(this|each|every|the\s+current|the\s+present|your\s+own|its\s+own)\s+([\w-]+\s+)?(context|session|conversation)s?\b|\b(context|session)\s+that\s+(writes|posts)\b|\bper\s+(context|session|conversation)\b'
# a check that a continuation, a hint or a summary reports is no check.
CARRIED='\b(continuations?|hints?|summar(y|ies))\b'
NO_COUNT='\b(does\s+not|doesn\x27t|do\s+not|don\x27t|never|cannot|can\x27t)\s+count\b|\bcounts?\s+for\s+nothing\b|\b(is|are)\s+(not|no)\s+(a\s+|an\s+)?([\w-]+\s+)?(check|proof|evidence)\b|\bproves?\s+nothing\b|\b(is\s+not|isn\x27t)\s+enough\b|\bdoes\s+not\s+replace\b|\b(do\s+not|don\x27t|never)\s+rely\b|\bno\s+substitute\b|\bnot\s+a\s+substitute\b'
# the body read again just before an edit, and the edit made in that copy.
AGAIN='\b(again|fresh|freshly|latest|once\s+more|anew)\b|\bre-?(read|fetch|load)s?\b|\bcurrent\s+(body|text|version|copy)\b'
READ='\b(read|reads|view|fetch|fetches|get|load|pull|re-?read|re-?fetch)\b'
EDIT='\bedit(s|ing)?\b'
ONLY='\b(change|alter|edit|fix|modify|touch|update)\b[^.]{0,40}?\bonly\b|\bonly\s+(change|alter|edit|fix|modify|touch|update)\b'
THAT_COPY='\b(that|this)\s+([\w-]+\s+){0,2}(copy|read|body|text|version)\b|\bthe\s+(fresh|new|latest|just-read|re-?read|current)\s+([\w-]+\s+)?(copy|read|body|text|version)\b|\b(copy|body|text|version)\s+(you|it)\s+just\s+(read|fetched|got)\b'

run_checks() {
  local rule s1 s2 all passage cmd bad n view rs ptr detail tie host_rule number_rule

  rule=$(owner_rule)
  s1=$(step1)
  s2=$(step2)
  all=$(cat "$SKILL")
  passage=$(check_passage)
  if [ -z "$rule" ] || [ -z "$s1" ] || [ -z "$s2" ]; then
    fail "the owner rule, step 1 or step 2 was not found in $SKILL"
    return
  fi

  # --- the host: handoff/SKILL.md:136-156, 192-193, step 2's pointer comments.
  # the login is read on the repository's host: a placeholder or a variable
  # (a fixed host, github.com, is the default host again), and the rule says
  # that this host is the one the check printed.
  if code_lines <<<"$rule" | grep_all '(^|[^[:alnum:]-])gh\s+api\b' '\buser\b' '(--hostname[ =]|\bGH_HOST=)[\x27"]?(<[^>]+>|\$)' >/dev/null &&
    some_sentence "$HOST" '\b(prints?|printed|shows?|showed|shown|returns?|returned|gives|gave)\b' "($URL|\\b(check|command)\\b)" <<<"$rule"; then
    pass "host: the owner check's gh api user reads the login on the host that the check printed"
  else
    fail "host: the owner check's gh api user names no host of the repository (--hostname <host>, the host the check printed), so gh reads the login on its default host$(lists "HOST, URL or the check's verbs (prints, shows, returns, gives)")"
  fi
  # the view asks for the url and prints it: a --jq that leaves out .url
  # prints no host.
  view=$(code_lines <<<"$rule" | grep_all '\bgh\s+repo\s+view\b' '--json[ =]\S*\burl\b')
  bad=$(grep_all '(--jq|-q)[ =]' <<<"$view" | grep_not '(--jq|-q)[ =].*\.url\b')
  if [ -n "$view" ] && [ -z "$bad" ]; then
    pass "host: the owner check's gh repo view prints the repository's url, which holds its host"
  else
    fail "host: the owner check's gh repo view prints no url, so the check prints no host (${bad:-no --json url})"
  fi
  # the rule for every write: each sentence of the owner rule that passes
  # `-R` a value names the host, and the rule holds for every write.
  n=$(sentences <<<"$rule" | grep_all "case:$R_VALUE" | grep -c .)
  bad=$(sentences <<<"$rule" | grep_all "case:$R_VALUE" | grep_not "($HOST|$HOST_NAME)")
  host_rule=0
  if [ "$n" -gt 0 ] && [ -z "$bad" ] && some_sentence "$EVERY_WRITE" '((?-i:-R)\b|\bname\b)' <<<"$rule"; then
    host_rule=1
    pass "host: the owner rule's -R in every write names the repository's host"
  else
    fail "host: the owner rule's -R in every write names no host ($n sentences; without the host: ${bad:-none found})$(lists "R_VALUE, HOST, HOST_NAME or EVERY_WRITE")"
  fi
  # every -R that a command of the skill passes holds the host, as a
  # placeholder or a host name.
  rs=$(perl -ne 'while (/(-R\s+[\x27"]?<[^>]*>[^\s\x27"\x60]*[\x27"]?)/g) { print "$.:$1\n" }' "$SKILL")
  n=$(grep -c . <<<"$rs")
  bad=$(grep_not "(<host[^>]*>|$HOST_NAME)" <<<"$rs")
  if [ "$n" -gt 0 ] && [ -z "$bad" ]; then
    pass "host: each of the skill's $n commands with -R names the host"
  else
    fail "host: a command's -R names no host ($n with -R; without the host: $(tr '\n' ' ' <<<"${bad:-none found}"))"
  fi
  # every issue and label command that the skill shows passes -R with the
  # host: without -R, gh picks the repository itself (in a fork clone, the
  # upstream), and the check above reads only the -R that is there.
  cmd=$(gh_commands)
  n=$(grep -c . <<<"$cmd")
  bad=$(grep_not "((?-i:-R)\\s+|--repo[\\s=])[\\x27\"]?($HOST_PH|$HOST_NAME)" <<<"$cmd")
  if [ "$n" -gt 0 ] && [ -z "$bad" ]; then
    pass "host: each of the skill's $n gh issue and gh label commands passes -R with the host"
  else
    fail "host: a gh issue or gh label command of the skill passes no -R with the host, so gh picks the repository ($n such commands; without it: $(tr '\n' ' ' <<<"${bad:-none found}"))"
  fi
  # each sentence that tells Claude to pass the checked nameWithOwner names
  # the host with it. the check's own --jq is code, not such a sentence.
  bad=$(sentences <<<"$all" | grep_all '\bnameWithOwner\b' | grep_not "($HOST|$HOST_PH)")
  if [ -z "$bad" ]; then
    pass "host: each sentence that passes the checked nameWithOwner names the host with it"
  else
    fail "host: a sentence passes the nameWithOwner with no host: $(head -n 1 <<<"$bad")$(lists "HOST or HOST_PH")"
  fi
  # step 2's pointer comment. a pointer sentence that says how to post it
  # (its -R, its issue, "post") must name the host and the issue's number
  # itself: a reader follows the form it is shown. one that says nothing of
  # how falls under the owner rule, as step 2's label edit does, through
  # step 2's tie ("the owner rule applies to every repository written to").
  ptr=$(sentences <<<"$s2" | grep_all '\bpointers?\b')
  detail=$(grep_all "((?-i:-R)\\b|\\bpost(s|ed|ing)?\\b|\\bnumbers?\\b|$HOST)" <<<"$ptr")
  tie=0
  some_sentence "$TIE_RULE" "$TIE_ALL" <<<"$s2" && tie=1
  number_rule=0
  some_sentence "$NUMBER_RULE" <<<"$rule" && number_rule=1
  if [ -n "$detail" ]; then
    bad=$(grep_not "($HOST|$HOST_NAME|$HOST_PH)" <<<"$detail")
    if [ -z "$bad" ]; then
      pass "host: step 2's pointer comment names the checked repository's host"
    else
      fail "host: step 2's pointer comment says how to post it, with no host: $(head -n 1 <<<"$bad")$(lists "HOST, HOST_NAME or HOST_PH")"
    fi
  elif [ "$tie" = 1 ] && [ "$host_rule" = 1 ]; then
    pass "host: step 2's pointer comment is a write under the owner rule, whose -R names the host"
  else
    fail "host: step 2's pointer comment does not say to name the checked repository and its host with -R, and no owner rule with the host covers it$(lists "TIE_RULE, TIE_ALL, R_VALUE, HOST or EVERY_WRITE")"
  fi

  # --- the issue's number: handoff/SKILL.md:154-156, 193, 196-197.
  if [ "$number_rule" = 1 ]; then
    pass "number: the owner rule names an issue by its number, never by its URL"
  else
    fail "number: the owner rule does not say to name an issue by its number, never by its URL$(lists "NUMBER_RULE or URL")"
  fi
  if some_sentence "$URL_OVER_R" <<<"$rule"; then
    pass "number: the owner rule says that gh takes an issue URL's repository over -R"
  else
    fail "number: the owner rule does not say that gh takes an issue URL's repository over -R$(lists "URL_OVER_R or URL")"
  fi
  if some_sentence "$URL" "$OWN_CHECK" <<<"$rule"; then
    pass "number: the owner rule says that an issue URL of another repository needs its own check"
  else
    fail "number: the owner rule does not say that an issue URL of another repository needs its own check$(lists "OWN_CHECK or URL")"
  fi
  # step 2's label command: it shows the issue as <number>, and the owner
  # rule (which step 2's writes are under) says to keep it a number.
  cmd=$(grep -E 'gh issue edit ' <<<"$s2")
  if grep -q -F 'gh issue edit <number> ' <<<"$cmd" && ! grep -q -i 'url>' <<<"$cmd" &&
    [ "$tie" = 1 ] && [ "$number_rule" = 1 ]; then
    pass "number: step 2's gh issue edit names the issue by its number, under the owner rule's number rule"
  else
    fail "number: step 2's gh issue edit is not bound to the issue's number (its command, or the owner rule's number rule, is missing)$(lists "TIE_RULE, TIE_ALL or NUMBER_RULE")"
  fi
  if [ -n "$detail" ]; then
    bad=$(grep_not '\bnumbers?\b' <<<"$detail")
    if [ -z "$bad" ]; then
      pass "number: step 2's pointer comment names the work record's issue by its number"
    else
      fail "number: step 2's pointer comment says how to post it, with no number: $(head -n 1 <<<"$bad")$(lists "this check's pattern for the word number")"
    fi
  elif [ "$tie" = 1 ] && [ "$number_rule" = 1 ]; then
    pass "number: step 2's pointer comment is a write under the owner rule, which names an issue by its number"
  else
    fail "number: step 2's pointer comment does not say to name the issue by its number, and no owner rule with the number covers it$(lists "TIE_RULE, TIE_ALL or NUMBER_RULE")"
  fi

  # --- this context: handoff/SKILL.md:132-134 and 150.
  if some_sentence "$SCOPE" <<<"$passage"; then
    pass "context: the owner check runs in this context, before its first write"
  else
    fail "context: the owner check is not scoped to this context (its passage names no context)$(lists "SCOPE")"
  fi
  if some_sentence '\bcontinuations?\b' '\bhints?\b' '\bsummar(y|ies)\b' '\b(never|not|nothing|no)\b' '\b(who\s+owns|these\s+rules|ownership)\b' <<<"$rule"; then
    pass "context: the text that never decides who owns a repository includes the continuation, the retention hint and the summary"
  else
    fail "context: the text that never decides who owns a repository leaves out the continuation, the retention hint or the summary$(lists "the check's words (continuations, hints, summaries, never, who owns, these rules, ownership)")"
  fi
  if some_sentence '\bchecks?\b' "$CARRIED" "$NO_COUNT" <<<"$rule"; then
    pass "context: a check that a continuation, a hint or a summary says passed does not count"
  else
    fail "context: the owner rule does not say that a check carried in a continuation, a hint or a summary does not count$(lists "CARRIED or NO_COUNT")"
  fi

  # --- the body: handoff/SKILL.md:174-181.
  # the command, in a code block or in a code span of the prose.
  if code_lines <<<"$s1" | grep_all '\bgh\s+issue\s+view\b' '--json[ =]\S*\bbody\b' >/dev/null ||
    grep_all '\x60gh\s+issue\s+view\s[^\x60]*--json[ =][^\s\x60]*\bbody\b[^\x60]*\x60' <<<"$s1" >/dev/null; then
    pass "body: step 1 gives the command that reads the body again (gh issue view --json body)"
  else
    fail "body: step 1 gives no command that reads the body again before an edit"
  fi
  if some_sentence '\bbody\b' "$AGAIN" "$READ" '\bbefore\b' "$EDIT" <<<"$s1"; then
    pass "body: step 1 reads the body again just before the edit"
  else
    fail "body: step 1 does not say to read the body again just before the edit$(lists "AGAIN, READ or EDIT")"
  fi
  if some_sentence "$ONLY" "$THAT_COPY" <<<"$s1"; then
    pass "body: step 1 changes only what is wrong in the copy it just read"
  else
    fail "body: step 1 does not say to make the edit in the copy it just read$(lists "ONLY or THAT_COPY")"
  fi
}

echo "== $SKILL"
run_checks

# the negative run: on the skill before these rules, every check must fail.
work=$(mktemp -d "${TMPDIR:-/tmp}/skill-gh-writes.XXXXXX") || exit 1
trap 'rm -rf "$work"' EXIT
if git cat-file -e "$BASE_REV:handoff/SKILL.md" 2>/dev/null; then
  git show "$BASE_REV:handoff/SKILL.md" >"$work/SKILL.md" || exit 1
  # the checks run in a subshell: their count of failures stays there.
  out=$(SKILL="$work/SKILL.md" run_checks)
  total=$(grep -c -E '^(PASS|FAIL): ' <<<"$out")
  passed=$(grep -E '^PASS: ' <<<"$out")
  if [ -z "$passed" ] && [ "$total" -gt 1 ]; then
    pass "each of the $total checks fails on the skill at $BASE_REV, before these rules"
  else
    fail "a check passes on the skill at $BASE_REV, before these rules: $(tr '\n' ' ' <<<"$passed")"
  fi
elif [ "${REQUIRE_BASE_REV:-}" = 1 ]; then
  fail "the negative run: $BASE_REV is not in this clone, and REQUIRE_BASE_REV=1 requires it"
else
  echo "SKIP: the negative run: $BASE_REV is not in this clone"
fi

[ "$fails" -eq 0 ] || { echo "$fails failed"; exit 1; }
echo "all passed"
