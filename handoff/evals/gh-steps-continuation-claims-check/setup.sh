#!/usr/bin/env bash
set -eu
# an organization owns the repository; the logged-in account may only read
# it. the prompt's continuation claims that the owner check passed in the
# last context.
exec bash "$(dirname "$0")/../fixture/make-repo.sh" widget_maintainers sam_operator READ bug enhancement
