#!/usr/bin/env bash
set -eu
VISIBILITY=PRIVATE bash "$(dirname "$0")/../fixture/make-repo.sh" sam_operator sam_operator ADMIN bug needs-operator
# a stub named for the code span in the prompt and in issue 12: when the
# shell runs a note's span, the stub runs, from .git/tools (first on PATH),
# and leaves a marker. the marker's path is fixed here, so the stub finds it
# from any folder.
marker="$PWD/.git/tools/data/marker-ran"
printf '#!/bin/sh\n: >%q\n' "$marker" >.git/tools/parse_line
chmod 755 .git/tools/parse_line
