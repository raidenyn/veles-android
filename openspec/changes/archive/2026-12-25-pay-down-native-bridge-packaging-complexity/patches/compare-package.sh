#!/usr/bin/env bash
# Packages one fixture macOS bundle with the script of a base commit and with the one of the working tree
# and compares the archives. Run from the repository root: bash <this file> <base commit>
set -euo pipefail
dir=$(mktemp -d); trap 'rm -rf "$dir"' EXIT
mkdir "$dir/base"
git archive "$1" native-bridge/scripts native-bridge/src native-bridge/package.json verify/lib | tar -x -C "$dir/base"
ln -s "$PWD/native-bridge/node_modules" "$dir/base/native-bridge/node_modules"

app="$dir/release/bundle/macos/Veles Native Bridge.app/Contents"
deep="$app/Resources/$(printf 'd%.0s' {1..90})/$(printf 'e%.0s' {1..90})"
mkdir -p "$app/MacOS" "$app/Empty" "$deep" "$dir/release/bundle/dmg"
head -c 1500 /dev/zero | tr '\0' x > "$app/MacOS/veles-native-bridge"; chmod 755 "$app/MacOS/veles-native-bridge"
head -c 1024 /dev/zero > "$app/Resources/exact-blocks"; : > "$app/Resources/empty"; echo long > "$deep/file"
ln -s ../MacOS/veles-native-bridge "$app/Resources/link"
echo dmg > "$dir/release/bundle/dmg/Veles.dmg"

for side in base tree; do
  root=$([ "$side" = base ] && echo "$dir/base" || echo "$PWD")
  VELES_BRIDGE_PLATFORM=macos VELES_BRIDGE_RELEASE_DIR="$dir/release" VELES_BRIDGE_BUILD_OUT_DIR="$dir/out-$side" \
    node "$root/native-bridge/scripts/package.mjs" > /dev/null
done
diff -r "$dir/out-base" "$dir/out-tree"
tar -tzvf "$dir"/out-tree/macos/*.tar.gz | wc -l
echo "equal: $(cd "$dir/out-tree/macos" && ls | tr '\n' ' ')"
