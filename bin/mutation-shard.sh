#!/usr/bin/env bash
# mutation-shard runs one reproducible part of the mutation gate.
# usage: bin/mutation-shard.sh --shard <i> --of <N> [--full-suite] --out <file>
#        bin/mutation-shard.sh --assignment --of <N>
# assignment: mutation index k belongs to ((k - 1) mod N) + 1.
# env: AUTO_HANDOFF_MUTATIONS selects the list; MUTATION_GATE selects one
# executable gate path. other MUTATION_* variables pass through unchanged.
# exit: 0 = all caught (or assignment printed); 1 = gate or mutation failed;
#       2 = usage or setup error, with no result written.
unset CDPATH
cd "$(dirname "$0")/.." || exit 2
exec python3 -I - "$@" <<'PY'
import os
from pathlib import Path
import re
import sys


def usage(message):
    print("mutation-shard: " + message, file=sys.stderr)
    sys.exit(2)


args = sys.argv[1:]
options = {}
while args:
    key = args.pop(0)
    if key not in ("--assignment", "--full-suite", "--shard", "--of", "--out"):
        usage("unknown option: " + key)
    if key in options:
        usage("duplicate option: " + key)
    if key in ("--assignment", "--full-suite"):
        options[key] = True
    else:
        if not args or args[0].startswith("--"):
            usage("missing value: " + key)
        options[key] = args.pop(0)
assignment = "--assignment" in options
required = {"--assignment", "--of"} if assignment else {"--shard", "--of", "--out"}
allowed = required if assignment else required | {"--full-suite"}
if not required <= options.keys() or (assignment and not options.keys() <= allowed):
    usage("expected --assignment --of N or --shard i --of N --out file")
for key in ("--of",) if assignment else ("--of", "--shard"):
    if not re.fullmatch(r"[0-9]+", options[key]) or int(options[key]) < 1:
        usage(key + " must be a whole number from 1")
n = int(options["--of"])
i = int(options.get("--shard", "1"))
if i > n:
    usage("shard must be in 1..N")
try:
    data = Path(os.environ.get("AUTO_HANDOFF_MUTATIONS", "handoff/tests/mutations.txt")).read_bytes()
except OSError as exc:
    usage("cannot read list: " + str(exc))
lines = [(number, line) for number, line in enumerate(data.split(b"\n"), 1) if line]
if n > len(lines):
    usage("N exceeds mutation count")
def shard_for(index, count):
    return index % count + 1


if assignment:
    for index, (number, _) in enumerate(lines):
        print(f"{number}\t{shard_for(index, n)}")
    sys.exit(0)
import hashlib
import subprocess
import tempfile

try:
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], stderr=subprocess.DEVNULL).decode().strip()
    if not re.fullmatch(r"[0-9a-fA-F]{40}", commit):
        usage("invalid git HEAD")
except (OSError, subprocess.CalledProcessError):
    usage("no git HEAD")
digest = hashlib.sha256(data).hexdigest()
selected = [(number, line) for index, (number, line) in enumerate(lines) if shard_for(index, n) == i]
mode = "full-suite" if "--full-suite" in options else "everyday"
with tempfile.TemporaryDirectory(prefix="mutation-shard-") as folder:
    shard_list = Path(folder) / "mutations.txt"
    shard_list.write_bytes(b"".join(line + b"\n" for _, line in selected))
    env = dict(os.environ, AUTO_HANDOFF_MUTATIONS=str(shard_list))
    command = [os.environ.get("MUTATION_GATE", "bin/test-auto-handoff-mutations.sh")]
    if mode == "full-suite":
        command.append("--full-suite")
    try:
        with subprocess.Popen(command, env=env, stdout=subprocess.PIPE) as run:
            chunks = []
            while chunk := run.stdout.read1(65536):
                chunks.append(chunk)
                sys.stdout.buffer.write(chunk)
                sys.stdout.buffer.flush()
            run.wait()
        output = b"".join(chunks).decode("utf-8", "surrogateescape").splitlines()
        gate_ok = run.returncode == 0
    except OSError as exc:
        print("mutation-shard: gate failed: " + str(exc), file=sys.stderr)
        output, gate_ok = [], False
outcomes = []
next_verdict = 0
for number, line in selected:
    name = re.sub(rb"^\[first of [0-9]+\] ", b"", line.split(b"|", 1)[0]).decode("utf-8", "surrogateescape")
    outcome = "not-run"
    for position in range(next_verdict, len(output)):
        verdict = output[position]
        match = re.match(r"^(caught    |SURVIVED  |ENDED     |BROKEN    |TIMEOUT   |MISSED    |ERROR     )(.*)$", verdict)
        if not match:
            continue
        word, text = match.groups()
        if text == name or text.startswith(name + ": ") or (word.strip() == "caught" and text.startswith(name + " (by a timeout: ")):
            outcome = word.strip().lower()
            next_verdict = position + 1
            break
    outcomes.append((number, outcome))
try:
    with open(options["--out"], "w", encoding="utf-8") as result:
        result.write(f"format\tauto-handoff-mutation-shard 1\nshard\t{i}\nof\t{n}\nmode\t{mode}\ncommit\t{commit}\nlist-sha256\t{digest}\n")
        for number, outcome in outcomes:
            result.write(f"mutation\t{number}\t{outcome}\n")
        result.write(f"end\t{len(outcomes)}\n")
except OSError as exc:
    usage("cannot write result: " + str(exc))
sys.exit(0 if gate_ok and all(value == "caught" for _, value in outcomes) else 1)
PY
