#!/bin/bash
# Luotsi macOS release validation. No upload or publication.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(uname -s)" == Darwin ]] || { echo "Run on macOS"; exit 1; }
export CSC_IDENTITY_AUTO_DISCOVERY=false
pnpm install --frozen-lockfile --filter @appubot/desktop...
pnpm -C packages/mcp-bridge build
(cd native/appubot-helper && swift build -c release -q && swift test --filter HeyAppuCoreTests)
pnpm -C apps/desktop typecheck
pnpm exec vitest run apps/desktop/src/main/electron/autopilot.test.ts apps/desktop/src/renderer/src/features/onboarding/luotsi.test.ts apps/desktop/src/renderer/src/features/bots/Autopilot.test.tsx apps/desktop/src/main/core/services/notifications.test.ts apps/desktop/src/main/core/services/goals.test.ts apps/desktop/src/renderer/src/features/apps/luotsiConnectorCatalog.test.ts apps/desktop/src/renderer/src/features/settings/nav.test.ts apps/desktop/src/main/electron/briefs.test.ts apps/desktop/src/main/core/services/connectors.test.ts apps/desktop/src/renderer/src/features/settings/projectCredit.test.tsx
pnpm -C apps/desktop build
pnpm exec tsx scripts/launch-smoke.mjs --timeout 90
out="$(mktemp -d "${TMPDIR:-/tmp}/luotsi-test.XXXXXXXX")"
pnpm -C apps/desktop exec electron-builder --mac dmg zip --publish never --config.directories.output="$out"
apps=("$out"/mac*/Luotsi.app)
test -x "${apps[0]}/Contents/MacOS/Luotsi"
cmp LICENSE "${apps[0]}/Contents/Resources/legal/LICENSE"
cmp NOTICE "${apps[0]}/Contents/Resources/legal/NOTICE"
node scripts/luotsi-package-test.mjs "${apps[0]}/Contents/MacOS/Luotsi"
for image in "$out"/*.dmg; do hdiutil verify "$image"; done
for zip in "$out"/*.zip; do unzip -tq "$zip"; done
shasum -a 256 "$out"/*.dmg "$out"/*.zip
