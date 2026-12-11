#!/usr/bin/env bash
# Refresh the STARSEED copy shipped under public/starseed from the
# worldseed source checkout (sibling directory in the sandbox).
set -euo pipefail
SRC="$(cd "$(dirname "$0")/../../worldseed" && pwd)"
DST="$(dirname "$0")/../public/starseed"
rm -rf "$DST"
mkdir -p "$DST"
cp -r "$SRC/index.html" "$SRC/css" "$SRC/js" "$DST/"
echo "published STARSEED from $SRC to $DST"
