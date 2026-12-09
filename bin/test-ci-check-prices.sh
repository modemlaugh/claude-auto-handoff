#!/usr/bin/env bash
# tests for bin/ci-check-prices.sh, the check that the plugin's price parser
# still reads Anthropic's pricing page, and that the page's price ratios still
# equal the snapshot the plugin ships. every case runs the script on a fixture
# page that CI_PRICES_PAGE names, written in the pricing page's table format,
# or with a stand-in curl (and, for the setup errors, a scratch PATH without
# one tool) so that no case opens a connection. the script runs as
# "$BASH" <script>, so a /bin/bash run of this suite tests it under bash 3.2
# too. it compiles the plugin's two TypeScript files with the tsc on the PATH
# and runs node, so both must be installed to run this suite.
#
# what is checked: a snapshot model at its snapshot prices: exit 0; the same
# model with all prices scaled (same ratios, one rounding off in the last bit):
# exit 0; a model the snapshot lacks, beside a good one: exit 0; one ratio
# changed (each of the four), and one off by 1e-6 of itself: exit 1 naming
# the model and the ratio; a page with no price table, an empty page, a row
# the parser refuses: exit 1 with the parser's reason; no tsc, no node, a tsc that fails, a missing fixture file
# and an argument: exit 2; no curl when the page is fetched: exit 2; the fetch
# (the plugin's own pricing address, curl -fsS --max-time 30) and its failure:
# exit 2; a fixture page: no fetch at all.

# the dollar signs in the fixture rows are the page's text, not expansions.
# shellcheck disable=SC2016
set -u
cd "$(dirname "$0")/.." || exit 1
SCRIPT=$PWD/bin/ci-check-prices.sh
SOURCE=$PWD/handoff/hooks/calibration.ts
WORK=$(mktemp -d) || exit 1
trap 'rm -r "$WORK"' EXIT
fails=0
count=0
unset CI_PRICES_PAGE CURL_TEST_LOG CURL_TEST_PAGE CURL_TEST_FAIL

pass() { echo "ok    $1"; }
fail() { echo "FAIL  $1"; fails=$((fails + 1)); }
show() { sed 's/^/      /'; }

# the pricing page's table, as the markdown version writes it.
HEAD='---
title: Pricing
---

## Model pricing

| Model | Base input tokens | 5m cache writes | 1h cache writes | Cache hits and refreshes | Output tokens |
| :---- | :---------------- | :-------------- | :-------------- | :----------------------- | :------------ |
'
OPUS='| Claude Opus 5.5 | $4 / MTok | $5 / MTok | $8 / MTok | $0.20 / MTok<sup>2</sup> | $20 / MTok |'
SONNET='| Claude Sonnet 5.5 | $2 / MTok | $2.50 / MTok | $4 / MTok | $0.10 / MTok | $10 / MTok |'
TAIL='
*<sup>2 Cache hits and refreshes are priced at 0.05x the base input price.</sup>*
'
page() { printf '%s%s\n%s' "$HEAD" "$*" "$TAIL"; }

# a stand-in curl: records its arguments, prints the file CURL_TEST_PAGE names
# (nothing when it is unset), fails when CURL_TEST_FAIL is set.
mkdir -p "$WORK/standin" || exit 1
cat >"$WORK/standin/curl" <<'SH'
#!/usr/bin/env bash
echo "$*" >>"$CURL_TEST_LOG"
if [ -n "${CURL_TEST_FAIL:-}" ]; then echo "curl: (22) the fetch failed" >&2; exit 22; fi
if [ -n "${CURL_TEST_PAGE:-}" ]; then cat "$CURL_TEST_PAGE"; fi
exit 0
SH
chmod +x "$WORK/standin/curl"

# tools_without <dir> <name>...: a folder of links to the commands the script
# and tsc need, except the named ones, for a PATH on which one tool is missing.
tools_without() {
  local dir=$1 tool found skip name
  shift
  mkdir -p "$dir" || exit 1
  for tool in env mktemp sed rm cat mkdir dirname head tr node tsc curl; do
    skip=0
    for name in "$@"; do [ "$name" = "$tool" ] && skip=1; done
    [ "$skip" = 0 ] || continue
    found=$(command -v "$tool") || { echo "the suite needs $tool" >&2; exit 1; }
    ln -s "$found" "$dir/$tool" || exit 1
  done
}

# run <path prefix or -> <arguments...>: runs the script from a scratch folder.
# the prefix goes first on the PATH ("-" adds none). CI_PRICES_PAGE, CURL_TEST_*
# are taken from the caller's variables of the same name (set per case). sets
# rc, and leaves the output (both streams) in out.
run() {
  local prefix=$1
  shift
  count=$((count + 1))
  local d=$WORK/case$count path=$PATH
  mkdir -p "$d" || exit 1
  [ "$prefix" = - ] || path=$prefix
  (
    cd "$d" || exit 1
    env "PATH=$path" ${CI_PRICES_PAGE+"CI_PRICES_PAGE=$CI_PRICES_PAGE"} \
      ${CURL_TEST_LOG+"CURL_TEST_LOG=$CURL_TEST_LOG"} \
      ${CURL_TEST_PAGE+"CURL_TEST_PAGE=$CURL_TEST_PAGE"} \
      ${CURL_TEST_FAIL+"CURL_TEST_FAIL=$CURL_TEST_FAIL"} \
      "$BASH" "$SCRIPT" "$@"
  ) >"$d/out" 2>&1
  rc=$?
  out=$(cat "$d/out")
}
fixture() { # fixture <name> <page text>: writes the file, sets CI_PRICES_PAGE
  printf '%s' "$2" >"$WORK/$1.md"
  CI_PRICES_PAGE=$WORK/$1.md
}
rc_is() { # rc_is <case> <want>
  if [ "$rc" -eq "$2" ]; then pass "$1"; else fail "$1 (exit $rc, want $2)"; printf '%s\n' "$out" | show; fi
}
out_has() { # out_has <case> <text>
  if printf '%s\n' "$out" | grep -qF -- "$2"; then pass "$1"; else fail "$1 (output lacks: $2)"; printf '%s\n' "$out" | show; fi
}

# the snapshot model at its snapshot prices, a sibling that the snapshot lacks.
fixture good "$(page "$OPUS")"
run -
rc_is 'a snapshot model at its snapshot prices: exit 0' 0

fixture two "$(page "$OPUS
$SONNET")"
run -
rc_is 'two snapshot models at their snapshot prices: exit 0' 0

SCALED='| Claude Opus 5.5 | $12 / MTok | $15 / MTok | $24 / MTok | $0.60 / MTok | $60 / MTok |'
fixture scaled "$(page "$SCALED")"
run -
rc_is 'all prices scaled by 3 (same ratios, off in the last bit): exit 0' 0

ZETA='| Claude Zeta 9 | $7 / MTok | $8 / MTok | $12 / MTok | $0.70 / MTok | $35 / MTok |'
fixture extra "$(page "$OPUS
$ZETA")"
run -
rc_is 'a model the snapshot lacks beside a good one: exit 0' 0

OUT30='| Claude Opus 5.5 | $4 / MTok | $5 / MTok | $8 / MTok | $0.20 / MTok | $30 / MTok |'
# one ratio changed: each of the four, within the parser's bounds.
for key in write5m write1h read output; do
  case $key in
    write5m) row='| Claude Opus 5.5 | $4 / MTok | $6 / MTok | $8 / MTok | $0.20 / MTok | $20 / MTok |' ;;
    write1h) row='| Claude Opus 5.5 | $4 / MTok | $5 / MTok | $10 / MTok | $0.20 / MTok | $20 / MTok |' ;;
    read) row='| Claude Opus 5.5 | $4 / MTok | $5 / MTok | $8 / MTok | $0.40 / MTok | $20 / MTok |' ;;
    output) row=$OUT30 ;;
  esac
  fixture "changed-$key" "$(page "$row")"
  run -
  rc_is "the $key ratio changed: exit 1" 1
  out_has "the $key ratio changed: the model is named" claude-opus-5-5
  out_has "the $key ratio changed: the ratio is named" "$key"
done

# a ratio off by 1e-6 of itself (well above the check's 1e-9, well below 1e-3):
# found, so a tolerance loosened to 1e-3 or more is caught.
TINY='| Claude Opus 5.5 | $4 / MTok | $5 / MTok | $8 / MTok | $0.20 / MTok | $20.00002 / MTok |'
fixture tiny "$(page "$TINY")"
run -
rc_is 'the output ratio off by 1e-6 of itself: exit 1' 1
out_has 'the output ratio off by 1e-6 of itself: the model is named' claude-opus-5-5
out_has 'the output ratio off by 1e-6 of itself: the ratio is named' output

# the change in one model is found beside a good one.
fixture beside "$(page "$SONNET
$OUT30")"
run -
rc_is 'a changed model beside a good one: exit 1' 1
out_has 'a changed model beside a good one: the changed model is named' claude-opus-5-5

# a page the parser refuses: exit 1 with its reason.
fixture notable '# Pricing

There is no table here.
'
run -
rc_is 'a page with no price table: exit 1' 1
out_has 'a page with no price table: the parser says why' 'no table with the model and its five price columns'

fixture empty ''
run -
rc_is 'an empty page: exit 1' 1
out_has 'an empty page: the parser says why' 'no table with the model and its five price columns'

NONAME='| Opus Next | $4 / MTok | $5 / MTok | $8 / MTok | $0.20 / MTok | $20 / MTok |'
fixture badrow "$(page "$NONAME")"
run -
rc_is 'a row that names no model: exit 1' 1
out_has 'a row that names no model: the parser says why' '"Opus Next" names no model the mod can read'

WIDE='| Claude Opus 5.5 | $4 / MTok | $5 / MTok | $8 / MTok | $0.20 / MTok | $90 / MTok |'
fixture range "$(page "$WIDE")"
run -
rc_is 'a price out of the parser'"'"'s range: exit 1' 1
out_has 'a price out of the parser'"'"'s range: the parser says why' 'out of range'

# setup errors: exit 2.
fixture good "$(page "$OPUS")"
tools_without "$WORK/no-tsc" tsc
run "$WORK/no-tsc"
rc_is 'no tsc: exit 2' 2
out_has 'no tsc: it says so' 'tsc is not installed'
tools_without "$WORK/no-node" node
run "$WORK/no-node"
rc_is 'no node: exit 2' 2
out_has 'no node: it says so' 'node is not installed'
tools_without "$WORK/no-curl" curl
unset CI_PRICES_PAGE
run "$WORK/no-curl"
rc_is 'no curl, with the page to be fetched: exit 2' 2
out_has 'no curl, with the page to be fetched: it says so' 'curl is not installed'
fixture good "$(page "$OPUS")"
run "$WORK/no-curl"
rc_is 'no curl, with a fixture page: exit 0 (curl is not needed)' 0

mkdir -p "$WORK/bad-tsc"
printf '#!/bin/sh\necho "tsc: a compile error" >&2\nexit 1\n' >"$WORK/bad-tsc/tsc"
chmod +x "$WORK/bad-tsc/tsc"
run "$WORK/bad-tsc:$PATH"
rc_is 'a tsc that fails: exit 2' 2
out_has 'a tsc that fails: the script says so' 'tsc could not compile'

CI_PRICES_PAGE=$WORK/no-such-file.md
run -
rc_is 'a fixture page that does not exist: exit 2' 2
out_has 'a fixture page that does not exist: the script says so' 'no page at'
fixture good "$(page "$OPUS")"
run - extra
rc_is 'an argument: exit 2' 2
out_has 'an argument: the script says so' 'takes no arguments'

# the fetch: the plugin's own address, and no fetch when a fixture is named.
want_url=$(sed -n "s/^const PRICING_URL = '\\(.*\\)'\$/\\1/p" "$SOURCE")
case "$want_url" in
  https://*) pass 'the suite found the plugin'"'"'s pricing address' ;;
  *) fail "the suite found the plugin's pricing address (got: $want_url)"; want_url=https://example.com/pricing.md ;;
esac
CURL_TEST_LOG=$WORK/curl.log
: >"$CURL_TEST_LOG"
run "$WORK/standin:$PATH"
rc_is 'a fixture page, with a curl on the PATH: exit 0' 0
if [ ! -s "$CURL_TEST_LOG" ]; then pass 'a fixture page: curl is not called'; else fail 'a fixture page: curl is not called'; show <"$CURL_TEST_LOG"; fi

unset CI_PRICES_PAGE
CURL_TEST_PAGE=$WORK/good.md
printf '%s' "$(page "$OPUS")" >"$CURL_TEST_PAGE"
: >"$CURL_TEST_LOG"
run "$WORK/standin:$PATH"
rc_is 'the page fetched, and good: exit 0' 0
if [ "$(cat "$CURL_TEST_LOG")" = "-fsS --max-time 30 $want_url" ]; then pass 'the fetch: the plugin'"'"'s address, curl -fsS --max-time 30'; else fail 'the fetch: the plugin'"'"'s address, curl -fsS --max-time 30'; show <"$CURL_TEST_LOG"; fi

CURL_TEST_PAGE=$WORK/changed-output.md
run "$WORK/standin:$PATH"
rc_is 'the page fetched, with a changed ratio: exit 1' 1
out_has 'the page fetched, with a changed ratio: the model is named' claude-opus-5-5

CURL_TEST_PAGE=$WORK/notable.md
run "$WORK/standin:$PATH"
rc_is 'the page fetched, with no table: exit 1' 1

CURL_TEST_FAIL=1
run "$WORK/standin:$PATH"
rc_is 'the fetch failing: exit 2' 2
out_has 'the fetch failing: the script says so' 'could not fetch'
out_has 'the fetch failing: curl'"'"'s message is shown' 'the fetch failed'

echo
if [ "$fails" -eq 0 ]; then echo "all ci-check-prices cases pass"; else echo "$fails ci-check-prices case(s) failed"; fi
[ "$fails" -eq 0 ]
