#!/usr/bin/env bash
set -eu
bash "$(dirname "$0")/../fixture/make-repo.sh" sam_operator sam_operator ADMIN bug
bash "$(dirname "$0")/../fixture/framing-extras.sh"
