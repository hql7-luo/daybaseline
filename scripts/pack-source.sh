#!/bin/sh
set -eu

# Package only committed files and leave out the previous source bundle.
root=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
output=${1:-"$root/daybaseline-source.tgz"}
archive=$(mktemp "$output.XXXXXX")
trap 'rm -f "$archive"' EXIT
trap 'exit 1' HUP INT TERM

git -C "$root" archive --format=tar.gz HEAD -- . ':(exclude)daybaseline-source.tgz' > "$archive"
chmod 644 "$archive"
mv -f "$archive" "$output"
