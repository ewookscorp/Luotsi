# Luotsi change notices

Release source archives contain the application code and notices for each published version. Website sources and internal development documentation are excluded.

## Luotsi 0.1.15 — local preview

The Windows desktop package is prepared for local testing of the project and team creation flow, remote team conversation routing, and the Microsoft Foundry Claude deployment connection. Public release and other platform packages are pending validation.

## Unreleased — remote team conversations

An allowed Telegram, Slack, Discord, WhatsApp or iMessage conversation can be assigned to a team led by that channel's bot. Each remote sender and conversation gets a separate persisted team thread; the desktop's selected thread stays unchanged. Bot replies from that thread return to the same channel, subject to the channel's existing allowed-user rules. Team chat currently accepts text only. Luotsi must remain running on the computer, and approvals that need the desktop still appear there. Settings offer a bot or team destination in English and Finnish. No cloud relay or mobile client was added.

## Unreleased — project and team creation

The desktop sidebar now has a visible project and team creation button. The creation dialog offers marketing, research, customer support, product development and custom team templates. A project description suggests a template locally without a model request. The user can edit the project brief and every proposed role, choose which existing bot supplies initial model settings, or assemble a team from existing bots. New bots are created without an automatic greeting or model request. Finnish labels and starter role content are included. Project and team data continue to use the existing group record; no separate project entity or cloud service is added.

## Unreleased — Microsoft Foundry Claude connection

Added a dedicated Claude on Microsoft Foundry model provider. It builds the Anthropic Messages URL from the user's Foundry resource name, accepts the user's deployment name, and checks the deployment with the Foundry API key. The connection uses `x-api-key` without an extra bearer header. The add dialog explains the difference between the deployment name, the Azure OpenAI endpoint and the Foundry project endpoint. No resource name, key or model is preconfigured. Focused protocol and desktop tests cover URL, authentication, deployment selection and OpenCode configuration. Live use requires a user's deployed model and key and has not been verified by this change.

## Luotsi 0.1.14 - release notifications

The desktop IPC and preload bridge expose a read-only check of public Luotsi releases on GitHub. App.tsx and About.tsx show optional startup and daily notices, manual checks and local release channel preferences. Installation remains manual. Version metadata updated in both package manifests.

## Luotsi 0.1.14 - Finnish model settings navigation

The Finnish settings page for adding model services is named Mallit ja palveluntarjoajat. Its sidebar label wraps to remain readable at the existing width. Bot-specific settings remain in their own section below.

## 2027-01-01 — approval server label

Approval details now display the built-in MCP server as Luotsi instead of exposing its inherited internal `appubot` identifier. Tool routing, saved approvals and external server names are unchanged. A regression covers the built-in and an external server.

## 2027-01-01 — group project brief

Groups can store a project purpose and goal alongside their members and shared knowledge. The brief is editable when creating or editing a group, visible in the group room, and included in each member's group prompt. Existing groups work without a brief. No separate project storage or background execution is introduced.

## 2027-01-01 — shared knowledge permission fix

Allowed authenticated member agents to call the group shared-knowledge read and write RPC methods. The methods existed but were missing from the agent role allowlist, so the real MCP bridge returned a permission error. Group membership checks remain in the service. A focused regression checks agent access and phone denial.
The bot's generated instructions and group prompt now name the shared-note tools explicitly, so the model can find them in a new conversation.

## 2027-01-01 — shared group knowledge

Each group can now keep up to 100 shared notes. Members can read and update them through agent tools, and the owner can edit them in group settings. Notes persist with the group and remain separate from individual bot memories.

## 2027-01-01 — interface links

Updated English interface text to use Luotsi download and support guidance.

## 2026-12-23 — project credits

The Finnish and English project descriptions now describe model choices without attributing development to a country.

## 2026-12-23 — SMTP checks and Finnish screen controls

Luotsi can verify a saved SMTP connection without sending a message. Adding or editing SMTP on a saved mailbox verifies the new credentials before saving and preserves IMAP monitoring.

Luotsi now translates the screen control bar, handoff timer, waiting states and desktop connection messages into Finnish.

## 2026-12-23 — release 0.1.11

Luotsi offers optional per-bot monitoring after IMAP setup, shows local check status after a summary is dismissed and distinguishes monitoring from scheduled routines. Finnish chat suggestions have been translated.

## 2026-12-23 — release 0.1.10

The mailbox form offers optional server templates for OVHcloud MX Plan Europe, IONOS Mail (.com), Gmail, Yahoo Mail and Fastmail alongside manual configuration. No provider or protocol is selected initially. Changing provider clears the password and replaces server details.

## 2026-12-23 — release 0.1.9

Luotsi added local IMAP and SMTP connections with user-supplied servers and ports. Each bot needs an explicit grant to monitor inbox counters. Mail checks never fetch subjects or bodies. Desktop users can send individual plain text messages after confirming the recipient and content. Credentials require encrypted system storage.

Luotsi added opt-in Gmail unread counts and primary Google Calendar availability checks for individually authorized bots. Checks use read-only Google API requests and can suggest a 30-minute weekday slot without booking it. Optional local Ollama summaries have a per-bot rolling attempt limit. The credits dialog shows the Luotsi project, maintainers, version, public source and licence above the retained third-party notices. Isolated package tests leave the installed URL handler alone.

Optional local reports identify empty files, recurring edits and possible copies based on names and sizes. The desktop can notify users without disclosing filenames. The daily overview supports exporting a report as a new text file and preparing a review request for another bot without granting folder access. Planning can remember a recurring task per bot with permission and suggest relevant connector templates locally.

The daily overview combines recent folder activity from local bots. Users can search by filename or bot, snooze individual changes, restore dismissed suggestions and mute chat cards overnight. Each bot can offer an optional two-question planning draft once a day after 08:00 local time.

Luotsi added optional per-bot folder monitoring, local change summaries and editable chat suggestions. The first bot offers help without file access. Choosing a folder starts monitoring its top-level file metadata. Users can pause all bots, turn monitoring off individually or forget a folder and its history. Folder checks run locally without calling a model.

## 2026-12-22 — personal names

First-run setup now asks how the assistant should address the owner and what the owner wants to call the first bot. Both names can be changed later under Settings → Bots → Names. The chosen owner name is stored in local settings and included in generated bot instructions; the assistant name uses the existing bot rename API. A blank owner name leaves the choice to the conversation. This does not rename the Luotsi app or its product branding.

## 2026-12-22 — release 0.1.8

Updated the root and desktop package versions to 0.1.8 for the next Windows, Linux and macOS release. This release includes the Luotsi text and credits updates and the European connector catalog from the previous change entries. The actual platform artifacts and validation are recorded separately.

Restored the first-line shebang in the MCP bridge and outside entry points. Their Luotsi modification comments had been placed above it, causing esbuild to reject both files during the release build.


Moved website sources and deployment configuration out of the desktop repository.

## 2026-12-22 — European connector choices

Added a first section for European options in the bundled connector setup. Nextcloud's official desktop sync can provide a local folder that Luotsi reads with its existing read-only filesystem connector. Proton Mail and Qwant have no verified connector. Existing file, web, GitHub and Google templates remain available under Other connections. Documented the distinction and Proton Mail Bridge requirements in `docs/CONNECTORS.fi.md`.

The website now has a prominent European options section with distinct availability labels, direct service documentation links, and a reminder that provider origin alone does not determine data location. Other model and connector choices remain visible.

## 2026-12-22 — visible product name and Luotsi credits

Replaced inherited AppuBot mentions in the bundled translation areas, bot import instructions, group and handoff messages, avatar generation prompts, selected status text and the public website. New bot imports use `luotsi-import.json`; the parser continues to accept older import documents. Settings → About → Credits now names Luotsi and ewooks first, with English and Finnish descriptions. About and the website link to the project and its credits. The original source attribution remains in the dedicated credits and licence notices, while internal package names and compatibility identifiers remain stable.

Also updated agent tool descriptions, MCP bridge messages, connection errors and ACP client titles in `packages/mcp-bridge/src`, `packages/client/src` and `packages/agent-runtime/src`. Their internal protocol identifiers remain unchanged for compatibility.

## 2026-12-22 — download button stability

Updated `website/site.js` to keep already-active download links in place while the release manifest loads. A tap during manifest loading can then reach the existing link instead of a removed element. Pending platform entries still become links only when the manifest marks a verified release ready.
## 2026-12-22 — Caramel-2 optional in macOS packaging

For Apple-silicon Mac builds without Apple's Metal compiler, the desktop can package without the optional Caramel-2 native voice module. The app already omits unavailable Apple-silicon voice models and falls back to another local speech model; `voice.status` now explains the reduced feature in Settings → Voice. Speech recognition and other voice models remain available. Documented the reduced-feature packaging path in `docs/BUILDING.md`.
## 2026-12-22 — distinct desktop bot avatars and local computer label

Restored the shape, colour, accessory and animated face renderer in `apps/desktop/src/renderer/src/components/ui/botSolid.ts`. The earlier Luotsi compass override drew the same static icon for every bot and left the existing face animation without nodes. The Luotsi app and bot avatars now use the available character geometry and motion again. In `apps/desktop/src/renderer/src/components/layout/RightPanel.tsx`, the local computer card uses the operating-system-aware label so Windows shows a PC label instead of "This Mac". `packages/chat-core/src/i18n/languages/fi.ts` supplies the Finnish labels on every platform. The avatar markup tests and desktop typecheck passed.
## 2026-12-22 — launch smoke dependency resolution

Updated `scripts/launch-smoke.mjs` to resolve its WebSocket implementation and client package from the desktop workspace. A filtered frozen install installs these for the desktop but not at the repository root, so the previous root-relative imports stopped the smoke test before it launched Electron. This keeps the test working without adding duplicate root dependencies.
## 2026-12-22 — mixed-provider bot team guide

Updated the homepage bot-group section to explain that members can use Mistral, OpenAI and Claude separately when the group uses each bot's own model. Added an English step-by-step guide, linked it from the homepage and guide index, and included it in the sitemap and website documentation renderer. Clarified that group turns run sequentially and providers bill users under their own terms.

## 2026-12-22 — bot groups on the homepage

Added an English homepage section that introduces group chats with a lead and role-based bots. The original CSS illustration shows bots handing work to each other in one conversation, with a responsive phone layout and a link to the downloads.

## 2026-12-22 — upright compass eyes

Aligned both eyes vertically at the same height in website/index.html and removed rotation from the floating motion in website/styles.css.

## 2026-12-22 — simplified compass eyes

In website/index.html, replaced the outlined eyes and pupils with two slanted white strokes with rounded ends. The compass still blinks and waves.

## 2026-12-21 — compass mascot face refinement

Removed the smile and cheek marks from the homepage mascot. Reworked the eyes into slightly larger, softly outlined shapes with clear pupils and highlights, keeping the compass silhouette and needle as the main identity.

## 2026-12-21 — primary website domain

Changed the public website, canonical metadata, sitemap, robots file, current documentation, release-note links and Microsoft 365 Copilot setup link to luotsi.org. Added the new domain and www alias to Cloudflare Pages, updated GitHub's homepage and Wiki links, and deployed permanent www and former-host redirects. The new site and redirects were checked in Chrome.

## 2026-12-21 — compass mascot face

Moved the mascot's eyes and smile onto the compass dial. Replaced the diagonal needle behind the face with separate north and south pointers, so the character reads clearly at desktop and phone sizes.

## 2026-12-21 — animated website mascot

Added a compass character to the English homepage with a gentle float, blink and wave. It uses inline SVG and CSS, needs no external assets, and stops moving when reduced motion is requested. Desktop and phone layouts were visually checked.

## 2026-12-21 — website colour and downloads

Brightened the English website with the compass teal, warm orange accents, stronger section contrast and clearer cards. Updated Windows and Linux x64 links to the verified public 0.1.6 release.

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
