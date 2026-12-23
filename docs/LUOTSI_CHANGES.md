# Luotsi change notices

## 2026-12-21 — Linux x64 preview packaging

Updated the Linux desktop description, Debian synopsis and AppImage launch arguments. The first DEB was repacked with updated metadata and checksums. Excluded the local bridge dependency inventory from distribution builds. Updated the download table and added release notes.

## 2026-12-21 — Windows browser launch and notification identity (0.1.6)

Luotsi now starts standard Windows Chrome and Edge installations directly for ordinary web URLs or an empty window. It checks for a new window belonging to the expected executable before targeting it. Other launches retain the existing driver. The development app uses a separate Windows identity so its notification shortcut cannot claim the installed app's ID. The packaged identity stays unchanged.

This record accompanies per-file notices where applicable. It does not replace the original LICENSE, NOTICE or third-party licences.

## 2026-12-21 — project initialization

- Based on AppuBot commit `f554ddf053807e4a0697d37e93ac2d07e6139fcb`; original authorship and history retained.
- `README.md`: replaced the upstream landing page with Luotsi's scope, development status and attribution. A modification notice is included in the file.
- `AGENTS.md`: appended Luotsi-specific maintenance and attribution instructions, with a modification notice.
- No application runtime changes in the initial setup.

- docs/BUILDING.md: documented local Windows/Mac builds, native prerequisites, release boundaries and separate signing costs; linked from README.md.
- Validation: pinned Windows dependency installation and desktop production compilation completed successfully; no application runtime, installer or Mac verification is claimed.

## 2026-12-21 — independent desktop preview 0.1.1

- Replaced distributed branding, compass icons, avatars, application ID, user-data directory, protocol, installer artwork and manual-update configuration. Original licences and source credits are retained, including the visible Rare UI attribution.
- Replaced the active first-run flow and removed vendor account, commerce, promotional, cloud, phone-pairing, support and app-broker entry points from the standalone desktop. Added guards against retired vendor URLs and excluded retired RPC namespaces. Existing local tools, approvals and user model endpoints remain.
- Added prominent user responsibility for model-provider charges, Mistral's direct provider preset and setup action, and a visible model/service switch label with provider setup on the Bots settings page. Free OpenCode models remain optional; no shared API key or affiliate identifier was added.
- Bundled source-only connections into Electron main after a runtime module-resolution failure; isolated launch smoke passed after the correction.
- Added the Finnish preview dictionary and default selection while preserving explicit saved language choices. Translation completeness remains unfinished and is reported separately, with English fallback. Added a Finnish user guide and a direct-connector guide.
- Added a local connector catalog for files, web, GitHub and six Google services. New connector templates start with no bot grants. Google uses a user-registered OAuth client and read scopes; configured secrets use the existing sealed storage. Live account testing remains required. Registered-client compatibility and secret handling are covered with a local fake MCP server, without paid API calls.
- Added an original static Cloudflare website, accurate per-platform download states, original README artwork, expanded user instructions, and selective upstream import/contribution guidance.
- Added local upstream report/patch tooling and a weekly current-user Windows task. It does not merge, execute fetched code, push or publish. Temporary-repository tests and an actual scheduled check succeeded.

The changed upstream file inventory is maintained in LUOTSI_MODIFIED_FILES.md. Source files carry modification notices where applicable; generated artwork is original Luotsi work. The initial import and its validation statements above are historical.

## 2026-12-21 — desktop preview 0.1.2

`features/onboarding/AgentsStep.tsx`: Copilot CLI is a primary first-run choice even when missing. Added Finnish/English guidance for own-account sign-in and the restricted Microsoft 365 preview, including organization/admin and billing prerequisites. Existing ACP transport is retained. `ProviderRow.tsx` clarifies a missing Copilot CLI; the Finnish provider hint no longer implies GitHub is the only account path. Package/release metadata is 0.1.2. No organization setting, entitlement, credential or billing policy was changed. Microsoft 365 end-to-end use and Entra-only status detection remain unverified.

## 2026-12-21 — desktop preview 0.1.3

- Fixed the recurring startup Apps error: chat suggestions now use local connector status, and retired Apps entry points route to Connections without calling removed vendor RPCs. The gateway reports a structured unavailable-method error instead of invoking a missing handler.
- Added a searchable Microsoft 365 Copilot setup entry and first-run button. Setup opens the interactive Copilot CLI for the official `/login` → Microsoft Entra route; GitHub login remains separate. Both account paths share the same CLI agent and its active account/model. No tenant, organization, email, credential or billing setting is shipped. The UI explains restricted Frontier preview eligibility, administrator prerequisites and provider charges.
- Microsoft 365 authentication and real model use remain unverified with an eligible organization account. CLI detection alone does not establish Microsoft 365 entitlement or login. No administrator policy, consent or spending setting was changed.
- Regression checks cover unavailable RPC dispatch, retired Apps calls, catalog discovery, the explicit setup button and the interactive authentication command. Version metadata is 0.1.3.

Validation for 0.1.3: desktop TypeScript checks passed; 19 focused desktop regression checks and 23 agent-provider checks passed. The Microsoft setup page was inspected in the local browser preview (mock account data). The built Electron application completed an isolated fake-agent turn on Windows. These checks do not verify a paid provider, Entra sign-in, Microsoft 365 entitlement or macOS execution. The Windows x64 installer is unsigned.

## 2026-12-21 — desktop preview 0.1.4 and public documentation

- Expanded the Microsoft 365 setup page with visible WinGet, Homebrew and npm installation options, version checking, terminal restart instructions and the distinction between the normal command prompt and the CLI's /login command. Added a link to the public step-by-step guide. Microsoft 365 live account/model acceptance is still pending.
- Rewrote docs/COPILOT.fi.md as a complete Finnish walkthrough with troubleshooting. Added a blog article, public guide/blog indexes, homepage navigation and a guide highlight. The static renderer reuses the canonical Markdown guide for website and Wiki publication; no organization is prefilled.
- At the owner's explicit request, made the repository public after a redacted scan of the ten Luotsi commits since upstream (no findings), enabled Wiki and published its guide. Prepared the unsigned Windows x64 0.1.4 preview for GitHub Releases. Website download activation is restricted to the project's own release path or its allowed hosts.
- Desktop TypeScript checks and the setup UI regression check passed after the installation instructions were added. Local static links were checked across five pages. Other platform packages, complete Finnish localization and real Microsoft 365 sign-in remain unverified.

Before public site deployment, the owner requested an English-only website. Added English guide/blog sources, English metadata/navigation/download text and canonical /guides/ and /blog/ routes. Older help URLs redirect to English, preserving the released client link. The Wiki retains a separate Finnish guide. Public Windows release v0.1.4 contains the verified unsigned installer and checksums; no macOS/Linux binaries were published.

## 2026-12-21 — desktop preview 0.1.5

Fixed the Microsoft 365 Copilot setup button's Windows console launch: resolve the installed CLI, unwrap its native executable from the downloaded batch shim and prepend the executable directory to the terminal PATH. A missing executable now returns no command instead of opening a non-working shell. Generated Windows console scripts select UTF-8 before reading paths, so accented user directories work. The runtime still opens the interactive CLI without ACP or GitHub login arguments for Microsoft sign-in.

Added a real Windows batch-file regression with accented paths, spaces and literal percent arguments, plus a native-shim authentication-command regression. These checks cover CLI launch, not Microsoft account eligibility. A prior real Microsoft Entra login attempt reached the Windows Microsoft broker and failed with access denied; the login issue remains unresolved and no successful Microsoft 365 model request is claimed. No organization or account defaults were added.

NOTICE: added a Luotsi-specific introduction identifying the independent derivative and original Luotsi modifications/artwork, followed by the unchanged upstream notice. Upstream asset descriptions are explicitly distinguished from Luotsi replacement artwork. Original attribution, licence exceptions and third-party notices remain.

Validation: 24 agent-provider tests, a real Windows console-script regression and desktop TypeScript checks passed. On the installed Copilot CLI, the legacy console launch failed and the fixed launch returned its version; the corrected terminal also resolved the copilot command. These checks do not establish Microsoft 365 entitlement or successful sign-in.

Documentation follow-up: made the eligible paid Microsoft 365 Copilot subscription/license requirement prominent before installation in both guides, the English website/blog, provider documentation and the setup-page source. A standard Microsoft 365 subscription, free Copilot chat or installing the CLI does not supply the entitlement. Preview/admin requirements and possible additional usage charges remain explicit. The published 0.1.5 installer is unchanged.
