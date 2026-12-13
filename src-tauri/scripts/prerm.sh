#!/bin/sh
set -e

# An upgrade must keep the updater running until APT finishes.
[ "${1:-}" = remove ] || exit 0

# Stop instances of the packaged executable before removing it.
for pid in $(pgrep -x luminashot 2>/dev/null || true); do
    executable=$(readlink "/proc/$pid/exe" 2>/dev/null) || continue
    [ "$executable" = /usr/bin/luminashot ] || continue
    kill "$pid" 2>/dev/null || true
done

exit 0
