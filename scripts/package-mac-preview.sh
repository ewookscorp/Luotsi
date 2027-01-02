#!/usr/bin/env bash
# Package an Apple silicon preview after the desktop and native helpers are built.
# The published app remains without Developer ID signing or notarization.
set -euo pipefail

if [[ "$(uname -s)" != Darwin || "$(uname -m)" != arm64 ]]; then
  echo "Run this script on an Apple silicon Mac." >&2
  exit 1
fi

root="$(cd "$(dirname "$0")/.." && pwd)"
release="$root/apps/desktop/release"
app="$release/mac-arm64/Luotsi.app"

cd "$root"
CSC_IDENTITY_AUTO_DISCOVERY=false pnpm -C apps/desktop exec electron-builder --mac --arm64 --dir --publish never

if [[ ! -d "$app" ]]; then
  echo "Missing packaged app: $app" >&2
  exit 1
fi

# electron-builder skips bundle signing when no Developer ID is configured. The
# Electron executable has a linker signature, but its bundle resources are not
# sealed. Sign the completed bundle locally before making the DMG and ZIP.
codesign --force --deep --sign - --timestamp=none "$app"
codesign --verify --deep --strict --verbose=2 "$app"

backup="$release/previous-mac-arm64-$(date +%Y%m%d%H%M%S)"
for name in Luotsi-arm64.dmg Luotsi-arm64.zip; do
  if [[ -e "$release/$name" ]]; then
    mkdir -p "$backup"
    mv "$release/$name" "$backup/$name"
  fi
done

CSC_IDENTITY_AUTO_DISCOVERY=false pnpm -C apps/desktop exec electron-builder \
  --mac dmg zip --arm64 --prepackaged "$app" --publish never

scratch="$(mktemp -d)"
mounted=0
cleanup() {
  if [[ "$mounted" == 1 ]]; then hdiutil detach "$scratch/dmg" >/dev/null 2>&1 || true; fi
  rm -rf "$scratch"
}
trap cleanup EXIT

hdiutil verify "$release/Luotsi-arm64.dmg"
mkdir -p "$scratch/dmg" "$scratch/zip"
hdiutil attach -nobrowse -readonly -mountpoint "$scratch/dmg" "$release/Luotsi-arm64.dmg" >/dev/null
mounted=1
codesign --verify --deep --strict "$scratch/dmg/Luotsi.app"
hdiutil detach "$scratch/dmg" >/dev/null
mounted=0
ditto -x -k "$release/Luotsi-arm64.zip" "$scratch/zip"
codesign --verify --deep --strict "$scratch/zip/Luotsi.app"
shasum -a 256 "$release/Luotsi-arm64.dmg" "$release/Luotsi-arm64.zip"
