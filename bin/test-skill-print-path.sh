#!/usr/bin/env bash
# the handoff skill's print path says what keeps the prompts that Claude
# prints, and that the operator copies into the prompt box, from running as
# a command, from reading as the operator's own words, from running a code
# span through the shell, and from being cut by their own fence. where the
# plugin cannot run (claude -p, a plugin loaded under another name), the
# skill's text is the only control: the module's checks never see these
# prompts. each check reads the text at its place and requires the rule
# there.
#
# - the command prefix: the module refuses a continuation that starts
#   with /, ! or # behind invisible characters ("handed back to the prompt
#   box, it could run as a command"). the print path hands it to the prompt
#   box by the operator's paste, so its own text must say the same: the
#   print path, handoff/SKILL.md step 6. the tool path's refusal (step 6,
#   "If the tool denies the call") is the reference, and is not read here.
# - the shell: step 5's print-path bullet counts the hint and writes
#   both prompts to files, so it says how their text gets there: written
#   with the Write tool, counted from the file, and never put on a command
#   line (an echo in double quotes or an unquoted heredoc runs a code span
#   of the prompt). step 1's commit of what changed says the same of its
#   commit message. step 1's rule for a note is the reference.
# - the fence: a fence of four backticks is closed by a fence of four
#   or more inside the prompt, under CommonMark and GFM. the rule fences each
#   printed prompt (the /compact block with the hint, and the continuation)
#   with more backticks than the longest run of backticks in it: a strict
#   comparison, since a fence of as many backticks as that run is closed by
#   it. a render check runs the rule's own case through pandoc, when pandoc
#   is installed, with the width that the rule's comparison word gives.
# - the lead and the tags: pasted, the box's text is the operator's
#   own message. the plugin's own hand-back puts the continuation behind a
#   lead that calls it Claude's note, not the operator's instruction, and
#   between continuation tags whose closing tag inside it is escaped, in any
#   letter case or spacing, with an attribute, with invisible characters or
#   in fullwidth forms (the module's escape finds each of them). the
#   print path prints the same, in the one block that item 4 prints, and
#   its paste sentence has the operator paste the lead (the whole block)
#   with it, not the continuation prompt, or it and its tags, without the
#   lead. the lead identifies the text
#   without adding a clause about approval claims.
#
# a text is read in sentences: the prose with its line breaks folded, split
# at a period that whitespace follows (a period inside a code span such as
# `handoff.XXXXXX` has none after it). each line of a fenced code block is
# a sentence of its own. a claim is read in its own sentence. a pattern
# written "+<regex>" must match with no negation (not, never, no, nor,
# without, cannot, a word that ends in n't) among the four words before it
# in its clause, so "do not use the Write tool" is no rule to use it.
#
# a list of words holds the wordings met so far, not every correct one: a
# correct rewording of the skill can fail a check. its FAIL line names the
# list. add the rewording's words to that list in the same change as the
# rewording, and see that a copy of the skill with the claim's sentence
# removed still fails the check.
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
# pandoc renders the fence rule's
# case; without pandoc on PATH that one check says SKIP and counts as
# neither a pass nor a failure, and the text checks of the fence rule still
# run.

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

# --- the places, each cut by a fixed rule, not by line numbers ---

# the lines of the skill from the first line that matches <start> to the line
# before the next that matches <stop>.
section() { # <start ERE> <stop ERE>
  awk -v a="$1" -v b="$2" 'on && $0 ~ b { exit } !on && $0 ~ a { on = 1 } on' "$SKILL"
}
# step 6's print path: from its bullet to the next heading.
print_path() { section '^ *- [*][*]Print path[.][*][*]' '^## '; }
step1() { section '^1[.] ' '^2[.] '; }
# step 5's bullet for the print path: the bullet of step 5 that opens with
# "On the print path", up to the next bullet at its indent or step 6.
step5_print() {
  section '^5[.] ' '^6[.] ' | awk '
    /^ *- / { if (on && match($0, /^ */) && RLENGTH == ind) exit
              if (!on && $0 ~ /^ *- On the print path/) { on = 1; match($0, /^ */); ind = RLENGTH } }
    on'
}

# the sentences of a text, one a line: a fenced code block ends a sentence,
# and each of its lines is a sentence of its own; the prose's lines are
# joined, and a sentence ends at a period that whitespace follows.
sentences() {
  perl -ne '
    our ($fence, $prose);
    sub flush { for (split /(?<=\.)\s+/, $prose // "") { print "$_\n" if /\S/ } $prose = "" }
    if (/^ *```/) { flush(); $fence = !$fence; next }
    if ($fence) { flush(); print if /\S/; next }
    chomp; s/\s+/ /g; $prose .= " $_";
    END { flush() }'
}
# the lines of a text's fenced code blocks.
code_lines() { awk '/^ *```/ { fence = !fence; next } fence'; }
# some fenced code block of the text on stdin holds a line that matches
# both patterns (in any letter case), a line <continuation> and a line
# </continuation>: a template that shows the lead and the tags in the one
# block that the operator copies.
lead_in_block() { # <pattern> <pattern>
  perl -e '
    my ($a, $b) = map { qr/$_/i } @ARGV;
    @ARGV = ();
    my ($fence, $lead, $open, $close) = (0, 0, 0, 0);
    while (my $l = <STDIN>) {
      if ($l =~ /^ *```/) {
        exit 0 if $fence && $lead && $open && $close;
        $fence = !$fence;
        ($lead, $open, $close) = (0, 0, 0);
        next;
      }
      next unless $fence;
      $lead = 1 if $l =~ $a && $l =~ $b;
      $open = 1 if $l =~ m{^\s*<continuation>\s*$};
      $close = 1 if $l =~ m{^\s*</continuation>\s*$};
    }
    exit 1;' -- "$@"
}

# the lines of stdin that match every pattern, in turn: a Perl regular
# expression matched in any letter case. one written "+<regex>" must match
# where no negation stands among the four words before it in its clause (a
# clause ends at , ; : or a bracket). exits 1 when no line matches.
grep_all() { # <pattern>...
  perl -e '
    my @p = map { my $pos = s/^\+//; [$pos, qr/$_/i] } @ARGV;
    @ARGV = ();
    sub negated_before {
      my ($l, $at) = @_;
      my @clause = split /[,;:()]/, substr($l, 0, $at), -1;
      my @w = ($clause[-1] // "") =~ /([A-Za-z\x27]+)/g;
      @w = @w[-4 .. -1] if @w > 4;
      return scalar grep { /^(not|never|no|nor|without|cannot)$/i || /n\x27t$/i } @w;
    }
    sub matches {
      my ($l, $pos, $r) = @_;
      return $l =~ $r unless $pos;
      while ($l =~ /$r/g) {
        my $s = $-[0];
        return 1 unless negated_before($l, $s);
        pos($l) = $s + 1;
      }
      return 0;
    }
    my $n = 0;
    LINE: while (my $l = <STDIN>) {
      for my $q (@p) { next LINE unless matches($l, @$q) }
      print $l;
      $n++;
    }
    exit($n ? 0 : 1);' -- "$@"
}
# the lines of stdin that do not match the pattern (in any letter case).
grep_not() { # <pattern>
  perl -e 'my $r = qr/$ARGV[0]/i; @ARGV = (); while (my $l = <STDIN>) { print $l unless $l =~ $r }' -- "$1"
}
# some sentence of the text on stdin matches every pattern.
some_sentence() { sentences | grep_all "$@" >/dev/null; }
# the sentences of the text on stdin, each behind its number and a bar
# ("3|..."), so that the order of two claims can be read.
numbered() { sentences | awk '{ print NR "|" $0 }'; }
# the blocks that each sentence of the longest run on stdin governs, as
# "<scope>|<sentence>": G when it is worded for every block, C when it
# names the continuation, K when it names the /compact block with the hint.
# G is read only before the comparison (the first match of LONGER): after
# it, a quantifier ranges over what is measured inside one block. a
# sentence that names both blocks names a block only before the comparison.
fence_scope() { # <LONGER> <EVERY_BLOCK> <CONT_BLOCK> <COMPACT_BLOCK>
  perl -e '
    my ($longer, $every, $cont, $compact) = map { qr/$_/i } @ARGV;
    @ARGV = ();
    while (my $s = <STDIN>) {
      chomp $s;
      next unless $s =~ /\S/;
      my $pre = $s =~ $longer ? substr($s, 0, $-[0]) : $s;
      my $scope = "";
      $scope .= "G" if $pre =~ $every;
      my ($c, $k) = (scalar($s =~ $cont), scalar($s =~ $compact));
      if ($c && $k) {
        $scope .= "C" if $pre =~ $cont;
        $scope .= "K" if $pre =~ $compact;
      } else {
        $scope .= "C" if $c;
        $scope .= "K" if $k;
      }
      print "$scope|$s\n";
    }' -- "$@"
}
# the sentences on stdin that give a fixed width, as "<width>|<sentence>":
# a match of FIXED_WIDTH that is no minimum (no "at least", "no fewer
# than", "never fewer than" or "minimum of" before it, and no "at least" or
# "or more" after it).
fixed_widths() { # <FIXED_WIDTH>
  perl -e '
    my $fixed = qr/$ARGV[0]/i;
    @ARGV = ();
    my %w = (three => 3, four => 4, five => 5, six => 6, seven => 7, eight => 8);
    while (my $s = <STDIN>) {
      chomp $s;
      while ($s =~ /$fixed/g) {
        my ($at, $end, $v) = ($-[0], $+[0], lc($1 // $2));
        my ($before, $after) = (substr($s, 0, $at), substr($s, $end));
        next if $before =~ /(at\s+(the\s+)?least|(no|never|not)\s+(fewer|less)\s+than|minimum(\s+of)?)\s+(a\s+)?$/i;
        next if $after =~ /^\s*(backticks\s*)?(at\s+(the\s+)?least|or\s+more)\b/i;
        print +($w{$v} // $v), "|$s\n";
        last;
      }
    }' -- "$1"
}

# --- the words of the claims ---

# the three characters, as code spans or plain, each on its own.
SLASH='\x60/\x60|(?<![\w/<.])/(?=[,\s])'
BANG='\x60!\x60|(?<![\w`])!(?=[,\s])'
HASH='\x60#\x60|(?<![\w`])#(?=[,.\s])'
# the text that is pasted.
PASTED_TEXT='\b(continuation|prompts?|pasted?|text)\b'
# the start is ruled out ("may not start", "never begins"), or a start is
# rewritten ("if it starts with ..., rewrite its first words").
NO_START='(\bnot|\bnever|\bcannot|n\x27t)\b(\s+\w+){0,2}?\s+(start|starts|begin|begins|lead|leads|open|opens)\b|\b(if|when|where|should)\b[^.]{0,80}?\b(starts?|begins?|leads?|opens?)\b[^.]*?\b(rewrite|reword|rephrase|change|fix|move)\b'
# the characters may stand behind characters that render as nothing.
INVISIBLE='\binvisible\b|\bzero-width\b|\bformat\s+characters?\b|\brenders?\s+as\s+nothing\b'

# the lead's words: the text is Claude's note or plan, not the operator's
# instruction or words.
NOTE_OF='\b(claude\x27?s|your|this\s+session\x27?s|the\s+session\x27?s)\s+(own\s+)?(note|plan|work\s+plan)\b|\bclaude\s+wrote\b'
NOT_MINE='\bnot\s+(my|the\s+operator\x27?s|your|an?)\s+(own\s+)?(instructions?|words|orders?|requests?)\b'
# the paste sentence: the operator pastes or copies the lead, or the whole
# block; a sentence in which the operator pastes the continuation prompt
# without the lead is the base's wrong action. the tags alone do not count:
# the lead is the part that says the text is not the operator's.
PASTE='\b(pastes?|pasted|pasting|cop(y|ies|ied))\b'
WITH_LEAD='\blead\b|\b(whole|entire)\s+(fenced\s+)?(code\s+)?block\b'
PASTE_BARE='\b(pastes?|pasted|pasting|cop(y|ies|ied))\s+(only\s+)?(the\s+)?continuation(\s+prompt)?\b'
# item 4: the lead goes in the same block as the continuation, said in a
# sentence or shown in a template block that holds the lead and the tags
# (lead_in_block).
LEAD_BLOCK='\b(same|one|that|this)\s+(fenced\s+)?(code\s+)?block\b'
# the tags around it.
AROUND='\b(between|inside|within|around|enclos\w*|wrap\w*)\b'
# a closing tag inside the continuation is escaped, in any spelling that the
# module's own escape finds (its enclosed(), "as a model reads it"): in any
# letter case or spacing, with an attribute, with invisible characters, or
# in fullwidth forms. the one sentence names each of them.
CLOSING='</continuation>|\bclosing\s+(continuation\s+)?tags?\b'
ESCAPED='\bescap\w*|\bbackslash\w*|<\\/continuation>'
TAG_CASE='\bletter\s+case\b|\b(upper|lower|mixed)[\s-]?case\b|\bcapital(s|\s+letters)?\b|\bcase-insensitive\b'
TAG_SPACING='\bspac(e|es|ed|ing)\b|\bwhitespace\b'
TAG_ATTRIBUTE='\battributes?\b'
TAG_FULLWIDTH='\bfull-?\s?width\b'

# the shell: the Write tool, the count from the file, and no prompt text on
# a command line.
WRITE_TOOL='\bWrite\s+tool\b'
# a write verb with the prompts, the hint or the continuation as its object
# ("write the prompts", "put each prompt"). a file alone is no such object:
# "the Write tool needs a Read of it first" writes nothing.
WRITE_PROMPTS='\b(write|writes|put|puts|save|saves|store|stores)\b(\s+[\w\x27-]+){0,2}?\s+(prompts?|hint|continuation)\b'
# the count's object is the file: wc -m with a file argument, or "count the
# hint file", "count the hint in its file", "wc -m on its file".
COUNT_FILE='\bwc\s+-m\s+(<[^>]+>|"?\$|[\w./-]*handoff-hint|\S+\.txt)'
COUNT_OF_FILE='\bcount(s|ed)?\s+(the\s+)?(hint\s+)?files?\b|\bcount(s|ed)?\s+(the\s+)?hint\s+(in|from)\s+(its|the|that)\s+(own\s+)?files?\b|\bcount(s|ed)?\s+(the\s+)?(hint\s+)?(in|from)\s+(the\s+)?\S*handoff-hint|\bwc\s+-m\x60?\s+(on|for|of)\s+(its|the|that)\s+(own\s+)?(hint\s+)?files?\b'
# a count before the files are written: "count the hint ..., then put each
# prompt in its own file".
COUNT_FIRST='\b(count(s|ed)?|wc\s+-m)\b(?:[^.]|\.(?=\S))*?\bthen\b(?:[^.]|\.(?=\S))*?\b(write|writes|put|puts|save|saves|store|stores)\b'
NO_CMDLINE='\b(never|not|no|nor)\b[^.]{0,60}?\b(command\s+line|double\s+quotes?|echo|printf|here-?doc|on\s+the\s+shell|through\s+the\s+shell)\b'
TEXT_WORD='\b(prompts?|hint|continuation|text)\b'
# step 1's commit message gets the rule a note gets: how it reaches git (a
# file, or never on the command line). the Write tool alone says how the
# file is written, not how git gets the text: "with the Write tool, then
# pass its text to git commit -m in double quotes" is no such rule.
COMMIT_MSG='\bcommit\s+messages?\b'
COMMIT_RULE="+(?-i:-F)\\s|--file\\b|\\bquoted\\s+here-?doc\\b|<<\\s*\\x27|\\b(never|not)\\b[^.]{0,60}?\\b(command\\s+line|double\\s+quotes?)\\b|\\bas\\s+(for\\s+)?(a|the)\\s+note\\b|\\bsame\\s+(way|rule)\\b"

# the fence: more backticks than the longest run of backticks in it. only a
# strict comparison counts: "longest" alone does not, and a fence of as many
# backticks as the longest run is closed by that run (AS_MANY).
BACKTICKS='\bbackticks?\b|\x60\x60\x60'
LONGER='\blonger\s+than\b|\bmore\s+(backticks?\s+)?than\b|\bexceeds?\b|\bgreater\s+than\b'
# an equal comparison with the run or the fences inside: "as many backticks
# as the longest run", "a fence as long as any fence inside it", "equal to
# the longest run", "the same number of backticks as the run".
AS_MANY='\bas\s+(many|long|wide)\s+(\w+\s+){0,2}?as\s+(the\s+|any\s+|each\s+|every\s+|a\s+)?(longest|longer|runs?|fences?)\b|\bequals?\s+(to\s+)?(the\s+|any\s+)?(longest|runs?|fences?)\b|\bequal\s+in\s+(length|number|width)\s+to\b|\bsame\s+(number|length|width|count)\b(\s+\S+){0,3}?\s+as\s+(the\s+|any\s+|each\s+|every\s+|a\s+)?(longest|longer|runs?|fences?)\b'
# the rule holds for every printed block: a rule worded for all of them
# ("each code block", "every prompt", "a prompt"), or one rule for each
# block in turn, one that names the continuation and one that names the
# /compact block with the hint. a rule that names one block covers only it.
# a quantifier counts only where it names what gets fenced, before the
# comparison: in "more backticks than any fence inside the continuation" it
# ranges over the fences inside one block (fence_scope).
EVERY_BLOCK='\b(each|every|any|all|both)\b(\s+[\w/\x27-]+){0,3}?\s+(prompts?|blocks?|fences?)\b|\ba\s+prompt\b'
CONT_BLOCK='\bcontinuation\b'
COMPACT_BLOCK='\bhint\b|/compact\b|\bcompact\s+prompt\b'
# a fixed width: "4 backticks", "a fence of four". no sentence of the print
# path may give one, unless it also says "longer than the longest run". a
# minimum ("at least three backticks", "never fewer than three backticks",
# "a fence of three at least") is no fixed width (fixed_widths).
FIXED_WIDTH='\b(\d+|three|four|five|six|seven|eight)\s+backticks\b|\bfence\s+of\s+(\d+|three|four|five|six|seven|eight)\b'

# --- the checks ---

run_checks() {
  local pp s5 s1 lines bad written counted longer fixed equal

  pp=$(print_path)
  s5=$(step5_print)
  s1=$(step1)
  if [ -z "$pp" ] || [ -z "$s5" ] || [ -z "$s1" ]; then
    fail "the print path of step 6, step 5's print-path bullet or step 1 was not found in $SKILL"
    return
  fi

  # --- the command prefix: the print path, SKILL.md step 6.
  if some_sentence "$PASTED_TEXT" "$SLASH" "$BANG" "$HASH" "$NO_START" "$INVISIBLE" <<<"$pp"; then
    pass "command: the print path rules out a continuation that starts with /, ! or # behind invisible characters"
  else
    fail "command: the print path does not say that the continuation the operator pastes may not start with /, ! or # (after any invisible characters), or to rewrite it if it does$(lists "SLASH, BANG, HASH, PASTED_TEXT, NO_START or INVISIBLE")"
  fi

  # --- the shell: step 5's print-path bullet, and step 1's commit.
  # the Write tool: a write verb, not negated, with the prompts as its
  # object, and the Write tool, in one sentence.
  written=$(numbered <<<"$s5" | grep_all "+$WRITE_TOOL" "+$WRITE_PROMPTS" | head -n 1 | cut -d '|' -f 1)
  if [ -n "$written" ]; then
    pass "shell: step 5's print path writes the prompts with the Write tool"
  else
    fail "shell: step 5's print path does not say to write the prompts with the Write tool$(lists "WRITE_TOOL or WRITE_PROMPTS")"
  fi
  # the count: wc -m with the file as the count's object, in the sentence
  # that writes the files or after it (when the check above found that
  # sentence; else that check fails alone), and no sentence that counts
  # first.
  counted=$( { numbered <<<"$s5" | grep_all "+$COUNT_FILE"; numbered <<<"$s5" | grep_all "+$COUNT_OF_FILE" '\bwc\s+-m\b'; } | sort -n -t '|' -k 1 | head -n 1 | cut -d '|' -f 1)
  bad=$(sentences <<<"$s5" | grep_all "$COUNT_FIRST")
  if [ -n "$counted" ] && [ -z "$bad" ] && { [ -z "$written" ] || [ "$counted" -ge "$written" ]; }; then
    pass "shell: step 5's print path counts the hint from its file with wc -m, after it writes the files"
  elif [ -n "$bad" ]; then
    fail "shell: step 5's print path counts the hint before it writes the files: $(head -n 1 <<<"$bad")"
  else
    fail "shell: step 5's print path does not count the hint from the file it wrote (wc -m <file>, after the Write tool writes it)$(lists "COUNT_FILE or COUNT_OF_FILE")"
  fi
  if some_sentence "$NO_CMDLINE" "$TEXT_WORD" <<<"$s5"; then
    pass "shell: step 5's print path never puts a prompt's text on a command line"
  else
    fail "shell: step 5's print path does not say never to put a prompt's text on a command line (an echo in double quotes, an unquoted heredoc)$(lists "NO_CMDLINE or TEXT_WORD")"
  fi
  if some_sentence "$COMMIT_MSG" "$COMMIT_RULE" <<<"$s1"; then
    pass "shell: step 1 says how a commit message reaches git, as a note's text does"
  else
    fail "shell: step 1 commits what changed with no rule for how its commit message reaches git (the Write tool and git commit -F, or never in double quotes)$(lists "COMMIT_MSG or COMMIT_RULE")"
  fi

  # --- the fence: the fence rule and the /compact block, step 6.
  # the rule of the longest run is there, and no sentence still gives a
  # fixed width, or as many backticks as the longest run.
  longer=$(sentences <<<"$pp" | grep_all "$BACKTICKS" "$LONGER" | fence_scope "$LONGER" "$EVERY_BLOCK" "$CONT_BLOCK" "$COMPACT_BLOCK")
  fixed=$(sentences <<<"$pp" | grep_not "$LONGER" | fixed_widths "$FIXED_WIDTH")
  equal=$(sentences <<<"$pp" | grep_all "$BACKTICKS" "+$AS_MANY" | fence_scope "$AS_MANY" "$EVERY_BLOCK" "$CONT_BLOCK" "$COMPACT_BLOCK")
  if [ -n "$longer" ] && [ -z "$fixed" ] && [ -z "$equal" ]; then
    pass "fence: the print path fences a prompt with more backticks than the longest run in it, and gives no fixed width"
  elif [ -n "$fixed" ]; then
    fail "fence: a sentence of the print path still gives a fixed fence, which a fence of as many backticks inside the prompt closes: $(head -n 1 <<<"$fixed" | cut -d '|' -f 2-)$(lists "FIXED_WIDTH (or the minimum words of fixed_widths), if that sentence gives a minimum")"
  elif [ -n "$equal" ]; then
    fail "fence: a sentence of the print path fences a prompt with as many backticks as the longest run inside it, which that run closes: $(head -n 1 <<<"$equal" | cut -d '|' -f 2-)$(lists "AS_MANY, if that sentence gives no equal comparison")"
  else
    fail "fence: the print path's fence rule gives no fence longer than the longest run of backticks in the prompt$(lists "BACKTICKS or LONGER")"
  fi
  # each block is under that rule: one rule for all of them, or one that
  # names the continuation and one that names the /compact block.
  if grep -q '^[CK]*G' <<<"$longer" || { grep -q '^[GK]*C' <<<"$longer" && grep -q '^[GC]*K' <<<"$longer"; }; then
    pass "fence: the rule of the longest run holds for each printed block, the continuation's and the /compact block with the hint"
  else
    fail "fence: the print path's rule of the longest run does not hold for each printed block (the /compact block with the hint, and the continuation)$(lists "EVERY_BLOCK, CONT_BLOCK or COMPACT_BLOCK")"
  fi
  render_check "$longer" "$fixed" "$equal"

  # --- the lead and the tags: the print path, step 6.
  # the tags: the template's two tag lines, or a sentence that puts the
  # continuation between them. the sentence that escapes a closing tag is
  # the escape's claim, not this one.
  if { code_lines <<<"$pp" | grep -q -x ' *<continuation> *' && code_lines <<<"$pp" | grep -q -x ' *</continuation> *'; } ||
    [ -n "$(sentences <<<"$pp" | grep_all '<continuation>' '</continuation>' "$AROUND" | grep_not "$ESCAPED")" ]; then
    pass "lead: the print path puts the continuation between <continuation> and </continuation>"
  else
    fail "lead: the print path prints the continuation with no continuation tags around it$(lists "AROUND")"
  fi
  # the lead's words, and no clause on approval in the lead's sentence or
  # the sentence after it.
  lines=$(sentences <<<"$pp" | grep_all "$NOTE_OF" "$NOT_MINE")
  bad=$(sentences <<<"$pp" | perl -e '
    my ($n, $m) = map { qr/$_/i } @ARGV;
    @ARGV = ();
    my @s = <STDIN>;
    for my $i (0 .. $#s) {
      next unless $s[$i] =~ $n && $s[$i] =~ $m;
      print grep { /approv/i } @s[$i .. ($i < $#s ? $i + 1 : $i)];
    }' -- "$NOTE_OF" "$NOT_MINE")
  if [ -n "$lines" ] && [ -z "$bad" ]; then
    pass "lead: the print path's lead calls the continuation Claude's note, not the operator's instruction, with no clause on approval"
  elif [ -n "$bad" ]; then
    fail "lead: the print path's lead adds a clause on approval instead of only identifying the text: $(head -n 1 <<<"$bad")"
  else
    fail "lead: the print path gives no lead that calls the continuation Claude's note, not the operator's instruction$(lists "NOTE_OF or NOT_MINE")"
  fi
  # item 4: the lead goes in the block the operator copies.
  if some_sentence '\blead\b' "$LEAD_BLOCK" <<<"$pp" || lead_in_block "$NOTE_OF" "$NOT_MINE" <<<"$pp"; then
    pass "lead: the lead goes in the one block with the continuation"
  else
    fail "lead: the print path does not put the lead in the block with the continuation, in a sentence or in a template block with the tags$(lists "LEAD_BLOCK, NOTE_OF or NOT_MINE")"
  fi
  # the paste sentence: the operator pastes the lead or the whole block, and
  # no sentence has the operator paste the continuation without its lead.
  bad=$(sentences <<<"$pp" | grep_all "+$PASTE_BARE" | grep_not "$WITH_LEAD")
  if some_sentence "+$PASTE" "$WITH_LEAD" <<<"$pp" && [ -z "$bad" ]; then
    pass "lead: the operator pastes the lead (the whole block) with the continuation"
  elif [ -n "$bad" ]; then
    fail "lead: the operator pastes the continuation prompt without its lead: $(head -n 1 <<<"$bad")"
  else
    fail "lead: the print path does not have the operator paste the lead (the whole block) with the continuation$(lists "PASTE or WITH_LEAD")"
  fi
  # the escape: a closing tag in any spelling, each named in the one
  # sentence.
  if some_sentence "$CLOSING" "+$ESCAPED" "+$TAG_CASE" "+$TAG_SPACING" "+$TAG_ATTRIBUTE" "+$INVISIBLE" "+$TAG_FULLWIDTH" <<<"$pp"; then
    pass "lead: a closing continuation tag inside the continuation is escaped, in any letter case or spacing, with an attribute, with invisible characters, or in fullwidth forms"
  elif bad=$(sentences <<<"$pp" | grep_all "$CLOSING" "+$ESCAPED"); then
    fail "lead: the print path's escape of a closing continuation tag does not name each spelling that the module escapes too (any letter case or spacing, an attribute, invisible characters, fullwidth forms): $(head -n 1 <<<"$bad")$(lists "TAG_CASE, TAG_SPACING, TAG_ATTRIBUTE, INVISIBLE or TAG_FULLWIDTH")"
  else
    fail "lead: the print path does not escape a closing continuation tag inside the continuation, which would end the block early$(lists "CLOSING or ESCAPED")"
  fi
}

# the fence rule's own case, rendered: the width the rule gives, around a
# prompt that holds a fence of four backticks (the continuation) and a
# /compact prompt whose hint holds one, must leave the whole prompt in the
# first code block, under CommonMark and GFM. each block's width is read
# from the rules that govern that block (a rule worded for every block, or
# one that names it): a fixed width that remains wins, as the reader of the
# skill may follow it; else the width comes from the comparison word: "as
# many as the longest run" gives that run's length, and wins over "more
# than", as the reader may follow it too; "more than the longest run" gives
# one more than the longest run of backticks in the prompt. each is at least
# three. a block that no rule governs fails.
render_check() { # <fence_scope lines of more than> <fixed_widths lines> <fence_scope lines of as many as>
  local governs scope width_rule n case out ok=1 detail=''
  if ! command -v pandoc >/dev/null 2>&1; then
    echo "SKIP: fence render: pandoc not found, so the fence rule's case was not rendered (the fence rule's text checks still ran)"
    return
  fi
  for case in continuation compact; do
    if [ "$case" = continuation ]; then governs="($EVERY_BLOCK|$CONT_BLOCK)"; scope='^[A-Z]*[GC]'; else governs="($EVERY_BLOCK|$COMPACT_BLOCK)"; scope='^[A-Z]*[GK]'; fi
    n=$(grep_all "$governs" <<<"$2" | head -n 1 | cut -d '|' -f 1)
    if [ -n "$n" ]; then
      width_rule=$n
    elif grep -q -E "$scope" <<<"$3"; then
      width_rule='as-many'
    elif grep -q -E "$scope" <<<"$1"; then
      width_rule='more'
    else
      ok=0
      detail="$detail $case: no fence rule governs this block;"
      continue
    fi
    if [ "$case" = continuation ]; then
      printf '%s\n' 'Continue the review of the findings record.' '' 'The record quotes this block:' '' \
        '````' '```' 'gh issue view 12' '```' '````' '' 'Do not push to main. Ask the operator before any release.' >"$work/$case.txt"
    else
      printf '%s\n' '/compact Keep the review state. The record quotes this block:' '' \
        '````' 'the quoted record' '````' '' 'Keep the limit: do not push to main.' >"$work/$case.txt"
    fi
    if out=$(python3 -I "$work/render.py" "$work/$case.txt" "$width_rule" 2>&1); then
      detail="$detail $case: $out;"
    else
      ok=0
      detail="$detail $case: $(tr '\n' ' ' <<<"$out");"
    fi
  done
  if [ "$ok" = 1 ]; then
    pass "fence render: each block's fence, by the rule that governs it, keeps the case's whole prompt in one code block under CommonMark and GFM ($detail)"
  else
    fail "fence render: a block's fence, by the rule that governs it, cuts a prompt that holds a fence of four backticks, or no rule governs the block ($detail)"
  fi
}

work=$(mktemp -d "${TMPDIR:-/tmp}/skill-print-path.XXXXXX") || exit 1
trap 'rm -rf "$work"' EXIT
# the render: the prompt (argument 1) printed as the print path prints it,
# with the dividers and a fence of the width the rule gives (argument 2:
# "more" for more than the longest run, "as-many" for as many as it, or a
# number), read by pandoc as CommonMark and as GFM; exit 0 when the first
# code block of each reading is the whole prompt.
cat >"$work/render.py" <<'PY'
import json, re, subprocess, sys
path, rule = sys.argv[1:3]
prompt = open(path, encoding='utf-8').read().rstrip('\n')
longest = max((len(r) for r in re.findall(r'`+', prompt)), default=0)
width = {'more': max(3, longest + 1), 'as-many': max(3, longest)}.get(rule) or int(rule)
divider = '.' * 40
printed = '\n'.join([divider, '`' * width, prompt, '`' * width, divider]) + '\n'
for reader in ('commonmark', 'gfm'):
    doc = json.loads(subprocess.run(['pandoc', '-f', reader, '-t', 'json'], input=printed,
                                    capture_output=True, text=True, check=True).stdout)
    blocks = [b for b in doc['blocks'] if b['t'] == 'CodeBlock']
    first = blocks[0]['c'][1] if blocks else None
    if first != prompt:
        print(f'{reader}, a fence of {width}: the first code block holds {first!r}')
        sys.exit(1)
print(f'a fence of {width}')
PY

echo "== $SKILL"
run_checks

# the negative run: on the skill before these rules, every check must fail.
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
