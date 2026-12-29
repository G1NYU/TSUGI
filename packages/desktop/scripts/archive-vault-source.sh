#!/usr/bin/env bash
# Deterministic corresponding-source archive; retain the complete verified
# checkout (including tracked vendored sources), not just an export subset.
set -euo pipefail
source=${1:?checkout directory}
expected=${2:?exact pinned commit}
archive=${3:?output tar.gz}
test "$(git -C "$source" rev-parse HEAD)" = "$expected"
test -z "$(git -C "$source" status --porcelain)"
epoch="$(git -C "$source" show -s --format=%ct "$expected")"
tar --sort=name --mtime="@$epoch" --owner=0 --group=0 --numeric-owner --format=gnu --exclude="$source/.git" -cf - "$source" | gzip -n > "$archive"
