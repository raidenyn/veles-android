#!/usr/bin/env bash
# compare-graph.sh <base ref>: the installer producer tasks of <base ref> and of the working tree must do
# the same on Windows, macOS and an unsupported system. Both build files run in scratch clones, with the
# operating system simulated and `xcrun` answered by the script below. No Gradle daemon is
# reused, because a daemon keeps the PATH it was started with and would not find the simulated tools.
set -euo pipefail
base=${1:?usage: compare-graph.sh <base ref>}
here=$(cd "$(dirname "$0")" && pwd)
repo=$(git rev-parse --show-toplevel)
scratch=$(mktemp -d "${COMPARE_TMP:-$HOME/.cache}/compare-graph.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
mkdir "$scratch/bin"
cat >"$scratch/bin/xcrun" <<'FAKE'
#!/bin/sh
if [ "$1" = dsymutil ]; then
  grep -q broken "$2" && exit 3
  echo "dsym of $(cat "$2")" >"$4"
else
  echo "/fake/$*"
fi
FAKE
printf '#!/bin/sh\nexec python3 "$@"\n' >"$scratch/bin/python"
chmod +x "$scratch/bin/xcrun" "$scratch/bin/python"
prepare() { # <side> <build file>
  git clone -q --shared "$repo" "$scratch/$1"
  git -C "$scratch/$1" checkout -q --detach "$base"
  sed 's/^val installerOsName = .*/val installerOsName = providers.gradleProperty("probeOs").get()/' "$2" >"$scratch/$1/build.gradle.kts"
  grep -q probeOs "$scratch/$1/build.gradle.kts"
  cat "$here/probe.gradle.kts" >>"$scratch/$1/build.gradle.kts"
  git -C "$scratch/$1" -c core.hooksPath=/dev/null -c user.name=probe -c user.email=probe@localhost commit -qam probe
}
run() { # <side>
  local head os
  cd "$scratch/$1"
  head=$(git rev-parse HEAD)
  for os in Windows Mac Linux; do
    config=windows; [ "$os" = Windows ] || config=macos
    PATH="$scratch/bin:$PATH" VELES_EMBEDDED_CARRIER=ambient VELES_BUILD_CHANNEL=ambient \
      VELES_INSTALLER_VERSION=7.8.9 VELES_WORKFLOW_RUN_ID=4711 \
      ./gradlew --warn --no-daemon --no-configuration-cache probeInstallerGraph -PprobeOs="$os" \
      -PinstallerReleaseConfig="native-bridge/installer/config/fixture-$config.json" >"$scratch/$1-$os.log" 2>&1 ||
      { cat "$scratch/$1-$os.log"; exit 1; }
    # The warnings of the symbol task are only in the log.
    { cat build/probe.txt; grep 'no debug image' "$scratch/$1-$os.log" || true; } |
      sed -e "s#$scratch/$1#<root>#g" -e "s#$head#<head>#g" >"$scratch/$1-$os.txt"
    rm -rf build
  done
}
git show "$base:build.gradle.kts" >"$scratch/old.kts"
prepare old "$scratch/old.kts"
prepare new "$repo/build.gradle.kts"
(run old) & old=$!
(run new) & new=$!
wait "$old"
wait "$new"
[ -z "${COMPARE_KEEP:-}" ] || cp "$scratch"/{old,new}-*.txt "$COMPARE_KEEP/"
# Equal lists prove nothing when a simulated tool did not start or the warnings are lost.
if grep 'A problem occurred starting process' "$scratch"/{old,new}-*.txt; then
  echo "a simulated tool did not start"
  exit 1
fi
grep -q 'no debug image' "$scratch/old-Mac.txt" || { echo "no warning of the symbol task was recorded"; exit 1; }
for os in Windows Mac Linux; do
  diff "$scratch/old-$os.txt" "$scratch/new-$os.txt" || { echo "different: $os"; exit 1; }
  echo "equal: $os, $(grep -c '^bridge[A-Za-z]*$' "$scratch/new-$os.txt") tasks, $(wc -l <"$scratch/new-$os.txt") lines"
done
