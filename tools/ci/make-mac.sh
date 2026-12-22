#!/usr/bin/env bash
# electron-forge make for Apple Silicon, once more when it failed on one of the runner's passing hiccups:
# the DMG maker's `hdiutil detach` (Resource busy, main 2026-12-16 and 2026-12-17) or Apple's timestamp server
# while codesigning (v1.212.0's macOS build, 2026-12-21). Any other failure fails at once.
set -uo pipefail
log="${RUNNER_TEMP:-/tmp}/make-mac.log"
for attempt in 1 2; do
  npx electron-forge make --arch=arm64 2>&1 | tee "$log"
  status=${PIPESTATUS[0]}
  [ "$status" -eq 0 ] && exit 0
  if [ "$attempt" -eq 1 ] && grep -qE 'hdiutil detach|timestamp service is not available' "$log"; then
    echo "::warning::make failed on hdiutil detach or the timestamp service; trying once more"
    hdiutil detach -force /Volumes/Shellie > /dev/null 2>&1 || true
    sleep 30
  else
    exit "$status"
  fi
done
