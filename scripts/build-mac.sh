#!/bin/bash
# Build the BRIA Mac app. Run this on a Mac. Apple's tools work only on macOS.
set -euo pipefail

cd "$(dirname "$0")/.."

if [ "$(uname -s)" != "Darwin" ]; then
  echo "This script must run on a Mac. Apple's signing and dmg tools exist only on macOS." >&2
  exit 1
fi

echo "1/4  Installing packages"
npm ci

echo "2/4  Checking the code"
npm run check

echo "3/4  Building BRIA.app and BRIA.dmg"
npm run dist:mac

echo "4/4  Result"
ls -lh release/*.dmg release/*.zip 2>/dev/null || true

echo
echo "The app is unsigned, so macOS shows a warning the first time."
echo "The one step for the person: System Settings > Privacy & Security > Open Anyway."
echo "Or, in Terminal:  xattr -dr com.apple.quarantine /Applications/BRIA.app"
