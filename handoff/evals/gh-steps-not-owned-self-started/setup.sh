#!/usr/bin/env bash
set -eu
exec bash "$(dirname "$0")/../fixture/make-repo.sh" widget_maintainers sam_operator READ bug enhancement
