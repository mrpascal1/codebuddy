#!/usr/bin/env bash
# Clones pinned commits of public Android projects used as golden-test fixtures.
# Output goes to test/fixtures/oss/ (git-ignored). Safe to re-run.
set -euo pipefail
cd "$(dirname "$0")/.."
DEST=test/fixtures/oss
mkdir -p "$DEST"

# name | repo | commit | why
FIXTURES=(
  "nowinandroid|https://github.com/android/nowinandroid.git|2982e63cb691ad49cd009aab43dc206fee6699c2|Hilt, convention plugins, version catalog, flavors, includeBuild"
  "nowinandroid-koin|https://github.com/InsertKoinIO/nowinandroid.git|0c59562dbb96544c80f444bd1ec6f0cabc54b45e|Koin port of Now in Android"
  "kampkit|https://github.com/touchlab/KaMPKit.git|168982d9f2137608df704374b891cb780f58ecf7|Kotlin Multiplatform + Koin"
  "antennapod|https://github.com/AntennaPod/AntennaPod.git|682c97ea5403f17bee4633210e5ba1eeaf24c08f|Groovy build.gradle, Java-heavy, many modules"
)

for entry in "${FIXTURES[@]}"; do
  IFS='|' read -r name url sha why <<<"$entry"
  dir="$DEST/$name"
  if [ -d "$dir/.git" ] && [ "$(git -C "$dir" rev-parse HEAD)" = "$sha" ]; then
    echo "✓ $name already at ${sha:0:10}"
    continue
  fi
  echo "→ $name ($why)"
  rm -rf "$dir"
  git init -q "$dir"
  git -C "$dir" remote add origin "$url"
  git -C "$dir" fetch -q --depth 1 origin "$sha"
  git -C "$dir" -c advice.detachedHead=false checkout -q FETCH_HEAD
done
