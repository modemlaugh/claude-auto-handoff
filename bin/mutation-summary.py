#!/usr/bin/env python3
# mutation-summary checks complete coverage and caught outcomes across shards.
# usage: python3 -I bin/mutation-summary.py --of N [--list file]
#        [--commit sha] result-file ...
# env: none. uses only the standard library; the default list is repository
# relative. exit: 0 = complete and caught; 1 = result faults; 2 = usage/setup.
import argparse
from collections import Counter
import hashlib
from pathlib import Path
import re
import sys

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--of", required=True, dest="count")
parser.add_argument("--list", default=str(Path(__file__).resolve().parent.parent / "handoff/tests/mutations.txt"))
parser.add_argument("--commit")
parser.add_argument("files", nargs="*")
args = parser.parse_args()
if not re.fullmatch(r"[0-9]+", args.count) or int(args.count) < 1:
    parser.error("N must be a whole number from 1")
n = int(args.count)
try:
    data = Path(args.list).read_bytes()
except OSError as exc:
    parser.error("cannot read list: " + str(exc))
names = {number: re.sub(rb"^\[first of [0-9]+\] ", b"", line.split(b"|", 1)[0]).decode("utf-8", "replace")
         for number, line in enumerate(data.split(b"\n"), 1) if line}
if n > len(names):
    parser.error("N exceeds mutation count")
digest = hashlib.sha256(data).hexdigest()
faults = []
shards = Counter()
coverage = Counter()
commit = args.commit
for file in args.files:
    def fault(message):
        faults.append(f"{file}: {message}")
    try:
        records = Path(file).read_text().splitlines()
    except (OSError, UnicodeError) as exc:
        fault("cannot read file: " + str(exc))
        continue
    if not records or records[0] != "format\tauto-handoff-mutation-shard 1":
        fault("invalid format")
    expected_headers = ["shard", "of", "mode", "commit", "list-sha256"]
    if [row.split("\t", 1)[0] for row in records[1:6]] != expected_headers:
        fault("invalid header order")
    headers = {}
    mutations = []
    ends = []
    for record in records[1:]:
        fields = record.split("\t")
        if len(fields) == 3 and fields[0] == "mutation" and fields[1].isdigit():
            mutations.append((int(fields[1]), fields[2]))
        elif len(fields) == 2 and fields[0] == "end":
            ends.append(fields[1])
        elif len(fields) == 2 and fields[0] in ("shard", "of", "mode", "commit", "list-sha256") and fields[0] not in headers:
            headers[fields[0]] = fields[1]
        else:
            fault("invalid record")
    shard = headers.get("shard", "")
    if shard.isdigit() and 1 <= int(shard) <= n:
        shards[int(shard)] += 1
    else:
        fault("invalid shard")
    if headers.get("of") != str(n):
        fault("of does not match N")
    value = headers.get("commit", "")
    if commit is None and re.fullmatch(r"[0-9a-fA-F]{40}", value):
        commit = value
    if not re.fullmatch(r"[0-9a-fA-F]{40}", value) or value != commit:
        fault("mismatched commit")
    if headers.get("list-sha256") != digest:
        fault("mismatched list digest")
    if headers.get("mode") not in ("everyday", "full-suite"):
        fault("invalid mode")
    if ends != [str(len(mutations))] or not records or not records[-1].startswith("end\t"):
        fault("shard ended early")
    for number, outcome in mutations:
        coverage[number] += 1
        if number not in names:
            fault(f"unknown list line {number}")
        if outcome != "caught":
            fault(f"mutation {number}: {names.get(number, 'unknown')}: {outcome}")
for shard in range(1, n + 1):
    if shards[shard] == 0:
        faults.append(f"missing shard {shard}")
    if shards[shard] > 1:
        faults.append(f"duplicate shard {shard}")
for number, name in names.items():
    if coverage[number] == 0:
        faults.append(f"missing list line {number}: {name}")
    if coverage[number] > 1:
        faults.append(f"duplicate list line {number}: {name}")
for message in faults:
    print(message)
sys.exit(1 if faults else 0)
