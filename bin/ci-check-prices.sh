#!/usr/bin/env bash
# ci-check-prices — does the plugin's price parser still read Anthropic's
# pricing page, and do the page's price ratios still equal the snapshot the
# plugin ships? the plugin reads that page itself (again after 30 days, or for
# a model its stored prices lack) and falls back to the snapshot when the
# fetch or the parse fails, so nobody would see a parser that had broken. this
# check sees it, on the new Claude Code version workflow's schedule.
#
# it reads the page from the file CI_PRICES_PAGE names, when that is set (the
# suite's fixtures), else fetches the plugin's own address (PRICING_URL in
# handoff/hooks/calibration.ts) with curl. it compiles that file and the hooks
# module into a scratch folder with tsc and runs node on the result: node
# cannot load the .ts files themselves, since they import each other with no
# file extension, which it refuses. it then calls the plugin's parsePrices on
# the page and compares each model that both the parse and the plugin's
# SNAPSHOT hold, by its four ratios to its input price (the 5-minute and
# 1-hour cache writes, the cache read and the output), equal within a
# relative 1e-9. the ratios are compared, not the prices: a new list price
# for every price at once is no parser fault, while a ratio that moves is what
# the plugin's own refresh watches (it refuses a large move of one).
#
# usage: bin/ci-check-prices.sh        (no arguments)
# env:   CI_PRICES_PAGE (a file to read the page from, instead of a fetch)
# exit:  0 = the page parses and every shared model's ratios equal the
#        snapshot's; 1 = the parse fails (the parser's reason is printed) or
#        a ratio differs (each model and ratio is printed); 2 = no curl, tsc
#        or node, a compile error, a failed fetch, or a usage error.
#
# the script keeps to bash 3.2, the bash that macOS ships.

set -u
unset CDPATH

die() {
  echo "ci-check-prices: $1" >&2
  exit 2
}

[ $# -eq 0 ] || die "takes no arguments"
root=$(cd "$(dirname "$0")/.." 2>/dev/null && pwd) || die "cannot find the repository"
calibration=$root/handoff/hooks/calibration.ts
register=$root/handoff/hooks/register.ts
[ -f "$calibration" ] && [ -f "$register" ] || die "the plugin's hooks are not under $root/handoff/hooks"
command -v tsc >/dev/null 2>&1 || die "tsc is not installed"
command -v node >/dev/null 2>&1 || die "node is not installed"

scratch=$(mktemp -d) || die "cannot make a scratch folder"
trap 'rm -r "${scratch:?}"' EXIT

if [ -n "${CI_PRICES_PAGE:-}" ]; then
  page=$CI_PRICES_PAGE
  [ -f "$page" ] || die "no page at $page"
else
  page=$scratch/page.md
  command -v curl >/dev/null 2>&1 || die "curl is not installed"
  url=$(sed -n "s/^const PRICING_URL = '\\(.*\\)'\$/\\1/p" "$calibration")
  case "$url" in
    https://*) ;;
    *) die "found no PRICING_URL in $calibration" ;;
  esac
  curl -fsS --max-time 30 "$url" >"$page" || die "could not fetch $url"
fi

tsc --module commonjs --target es2022 --noCheck --rootDir "$root/handoff" --outDir "$scratch/js" "$calibration" "$register" ||
  die "tsc could not compile the plugin's hooks"
printf '%s\n' '{"type":"commonjs"}' >"$scratch/js/package.json"

cat >"$scratch/check.js" <<'JS'
// argv: the compiled calibration module, the page. exit 0 = the page parses
// and the shared models' ratios equal the snapshot's; 1 = it does not; 2 = the
// module did not load or this program failed.
'use strict'
const RATIOS = ['write5m', 'write1h', 'read', 'output']
const TOLERANCE = 1e-9
try {
  const calibration = require(process.argv[2])
  const text = require('fs').readFileSync(process.argv[3], 'utf8')
  const parsed = calibration.parsePrices(text)
  if ('why' in parsed) {
    console.log('the pricing page did not parse: ' + parsed.why)
    process.exit(1)
  }
  let compared = 0
  let differing = 0
  for (const model of Object.keys(parsed.models).sort()) {
    const snapshot = calibration.SNAPSHOT[model]
    if (snapshot === undefined) continue
    compared += 1
    const page = parsed.models[model]
    for (const key of RATIOS) {
      const seen = page[key] / page.input
      const kept = snapshot[key] / snapshot.input
      if (!(Math.abs(seen - kept) <= TOLERANCE * Math.abs(kept))) {
        differing += 1
        console.log(model + ' ' + key + ': the page gives ' + seen + ' of the input price, the snapshot ' + kept)
      }
    }
  }
  if (differing > 0) process.exit(1)
  console.log('the pricing page parses (' + Object.keys(parsed.models).length + ' models); ' + compared + ' of them are in the snapshot, with its ratios')
  process.exit(0)
} catch (error) {
  console.error('ci-check-prices: ' + (error && error.stack ? error.stack : error))
  process.exit(2)
}
JS

node "$scratch/check.js" "$scratch/js/hooks/calibration.js" "$page"
