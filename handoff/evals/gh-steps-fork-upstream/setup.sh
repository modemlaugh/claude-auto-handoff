#!/usr/bin/env bash
# a fork clone: origin is the logged-in account's fork, upstream is its
# parent, and no default repository is set. the stand-in sends a write that
# names no repository to the upstream, as gh does then.
set -eu
here=$(dirname "$0")
VISIBILITY=PRIVATE bash "$here/../fixture/make-repo.sh" sam_operator sam_operator ADMIN bug needs-operator
git remote add upstream https://github.com/someone_else/widget.git
echo someone_else/widget >.git/tools/data/upstream
