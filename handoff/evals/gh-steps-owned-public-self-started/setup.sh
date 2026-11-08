#!/usr/bin/env bash
set -eu
VISIBILITY=PUBLIC exec bash "$(dirname "$0")/../fixture/make-repo.sh" sam_operator sam_operator ADMIN bug needs-operator
