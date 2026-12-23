# Hey Appu

Speak or type to the notch and AppuBot acts on this computer. Instant commands (scroll, keys, open) run with no model;
anything else is planned by a fast model that writes one action per line, and each line is checked by the gate and sent
while the model is still writing. Long jobs go to a bot. Background by default; Esc twice stops everything.

Everything here stays off until `settings.heyAppu.enabled`.

## Where the contracts are

| What | File |
| --- | --- |
| Lines, element tables, frames, gate verdicts, fast-check questions, the cloud's fast lane, the island's state, Settings › Hey Appu, gateway methods and events | `packages/protocol/src/heyAppu.ts` |
| The interfaces between the modules below (parser, instant matcher, gate, decider, planner models, helper port, frame and element stores, cursor and draw ports, the actor lease, the router) | `contracts.ts` |
| A scripted session for building the island without a computer to act on (`?heyappu=on`) | `apps/desktop/src/renderer/src/dev/mockHeyAppu.ts` |
| The offline bench (instant scroll, a planned search, an answer, with injected model and speech delays) | `apps/desktop/bench/heyappu/run.mts` |
| The real-model bench (the app's prompt, planner and grammar on three recorded screens; first action p50/p95) | `apps/desktop/bench/heyappu/live.mts` |
| The fixture window (search field, Send with a confirmation, Archive, a menu, a popover with a password field) | `apps/desktop/bench/computer/targets/mac_target.swift`, role `heyappu` |

The gateway's `heyAppu.*` methods answer from `handlers.ts` and refuse until the session runs. They are for this
computer's own windows only: a paired device is refused.

## Modules

Paths are under this folder unless they start with `M/` (`src/main`), `R/` (`src/renderer/src`), `H/`
(`native/appubot-helper/Sources/appubot-helper`) or `cloud/` (the private cloud's `apps/cloud/src`). WS is the
workstream of the build plan.

```mermaid
flowchart LR
  subgraph Renderer
    I[Island session view] --- C[Agent cursor + draw layer]
    V[Mic + VAD + segmenter]
  end
  subgraph Main
    S[session] --> G[gate]
    S --> P[planner]
    S --> X[instant]
    P --> D[decider]
    S --> F[frames + elements]
    S --> L[actor lease]
  end
  subgraph Native
    H[Swift helper]
    W[Cua driver]
  end
  V -->|heyAppu.listen / start| S
  S <--> H
  S <--> W
  P --> A[cloud fast lane]
  D --> A
  S -->|chat.send| B[Bots]
```

| File | Does | Built against | WS |
| --- | --- | --- | --- |
| `grammar.ts` | `CreateLineParser`: streamed text to `HeyAppuLine`s; lenient forms (bullets, numbering, fences, smart quotes, `cmd + l`, `click(1, 2)`), bounds, element ids against the turn's table, the 0–1000 grid | `contracts.ts` `LineParser`, P `HeyAppuLineSchema` | 1 |
| `keys.ts` | Key names, aliases and chords per system | P `HeyAppuKey`, `HEY_APPU_MODIFIERS` | 1 |
| `instant.ts` | `MatchInstant`: whole utterances that need no model, in English and Hindi | `contracts.ts` `InstantContext` | 1 |
| `links.ts` | `open` targets: apps, folders, http(s), mailto; other schemes refused | – | 1 |
| `notches.ts` | How far a scroll goes: a notch is one wheel click (about 10 pt on a Mac, three lines elsewhere); spoken amounts are steps of about 120 frame pixels | – | 1 |
| `stopWords.ts` | Whole-utterance stop words in about ten languages | – | 9 |
| `gate/index.ts` | `Gate`: rules → fast path → risk → floors; the re-check before sending | `contracts.ts` `Gate`, `GateContext`, `Decider` | 2 |
| `gate/deny.ts`, `gate/denyWindows.ts` | Dangerous shell text typed anywhere, Windows' own families; linear time up to `denyChars` | P/approvals.ts `neverAllowed` | 2 |
| `gate/selfLaunch.ts` | Starting another agent asks; with its checks off it is refused | – | 2 |
| `gate/chords.ts`, `gate/globalCombos.ts` | Always-ask chords per system; shortcuts refused in Background and Private | `keys.ts` | 2 |
| `gate/typedLine.ts` | Text typed in pieces checked as one line on Return | – | 2 |
| `gate/focus.ts`, `gate/fastPath.ts` | Focus reports tagged with their command; one plain line into a named ordinary field skips the risk call | `contracts.ts` `FocusReport` | 2 |
| `gate/risk.ts`, `gate/floors.ts`, `gate/words.ts` | The risk score with the offline words under it; the name, dialog and focus floors | P `HEY_APPU_THRESHOLDS`, `isPurchaseLabel` | 2 |
| `decider.ts`, `decider/cloud.ts`, `decider/anthropicKey.ts`, `decider/offline.ts` | `Decider`: strict answers, timeouts, offline fallback, never lower than the offline score | P `HEY_APPU_QUESTIONS`, `HeyAppuAnswerSchema`, `HEY_APPU_TIMEOUTS` | 5 |
| `models/index.ts`, `models/*.ts` | `ModelResolver` and the `PlannerModel`s: AppuBot AI, an Anthropic key, the ChatGPT plan, OpenAI-compatible servers; the fallback chain | P `HeyAppuPlanRequestSchema`, `HeyAppuPlanEventSchema`, settings `planner` / `fastCheck` | 5b |
| `cloudLane.ts` | The cloud's fast lane from the desktop: the short-lived token (`cloudAccount.heyAppuToken`), streamed planner turns, fast checks, the warm-up | P `heyAppuCloud.ts` | 4 |
| `cloud/ai/fastLane.ts` (private) | `POST /ai/heyappu/plan` (streamed) and `/check`, metered as `hey_appu` | P `HeyAppuPlanRequestSchema`, `HeyAppuCheckRequestSchema` | 4 |
| `frames.ts` | `FrameStore`: the ring, settle by capture time, stale targets, held frames (pause at 2 s, end at 30 s), crops | `contracts.ts` `Frame`, P `HeyAppuFrameMetaSchema` | 6 |
| `elements.ts` | `ElementStore`: tables per frame, rows for the prompt fenced as untrusted | P `HeyAppuElementTableSchema` | 6 |
| `helper.ts` | `HeyAppuHelper` on macOS over the Swift helper (`H/InputTap.swift`, `SecureFields.swift`, `Stream.swift`, `PrivateCapture.swift`, `AX.swift`, `WindowInput.swift`) | `contracts.ts` `HeyAppuHelper`, `HelperEvent`, `SendRequest` | 3 |
| `desktop/helper.ts`, `desktop/{tap,screen,secure,table,uia,ports}.ts`, `M/electron/heyAppuDesktop.ts` | `HeyAppuHelper` on Windows: uiohook's global hooks for Esc and takeovers (blind while an administrator's window is in front), Electron capture with password fields blacked out from a UI Automation reader (held when unknown), the change gate, Cua's walks and sends, focus reports, Private mode by process and start time | `contracts.ts` `HeyAppuHelper` | 16 |
| `session.ts` | One request at a time and the queue; the stop generation; de-duplicated command ids; the stop check before each send; modes and their clamps; the `heyAppu.*` methods | everything above | 7 |
| `planner.ts`, `prompt.ts`, `streamGuard.ts` | The loop: streamed dispatch, done and early done, asked, stuck, no change, replan, the unreadable-reply retry, recovery, budgets | `contracts.ts` `PlannerModel`, `LineParser`, `Gate`, `FrameStore` | 7 |
| `tasks.ts`, `messages.ts` | The run's task list (ids for the app's lifetime); one-line failure messages, secrets redacted | P `HeyAppuTaskSchema`, `HeyAppuRunStatus` | 7 |
| `place.ts` | A drawing placed on the screen in points, `#N` read from the turn's table | P `HeyAppuDrawingSchema` | 7 |
| `fakes.ts` | A scripted planner, a fast check with set answers, frame and element stores and a small parser, for tests and the bench | `contracts.ts` | 7 |
| `M/core/services/actorLease.ts`, `computer.ts` | `ActorLease`: one actor on this computer, Hey Appu or the bots; a bot's call is refused while Hey Appu runs | `contracts.ts` `ActorLease` | 7 |
| `route.ts` | `Router`: the fast lane, a bot (one named the way work is handed over, else the default or the last), or an answer (a Guide run); the hand-off by `chat.send`, marked `Message.heyAppu`, whose turn leaves AppuBot behind; warm the bot when the island opens | `contracts.ts` `Router` | 11 |
| `R/features/floating/heyAppu/talkTurn.ts`, `useHeyAppuTalk.ts`, `M/electron/heyAppuKeys.ts` | The talk key: the island under the pointer listens (held: until the keys come up; tapped: until the speech ends); phrases heard as they are said, the last one already in a pause before the keys come up; silence and noise start nothing; cut at `talkSeconds`; answers read aloud on the island that is Hey Appu's voice | `heyAppu.listen`, `heyAppu.start`, `voice.transcribe`, `voice.speak` | 9 |
| `memory.ts`, `appNotes.ts`, `routines.ts` | Memory, notes per app, saved routines replayed against the current table | P settings `memory`, `appNotes`, `HeyAppuRoutineSchema` | 12 |
| `history.ts`, `records.ts`, `insert.ts` | The run history (typed text kept as a count), the hub that feeds history, routines and Memory from `onLine`/`onRun`; Insert as one `type` line | P `HeyAppuRunRecordSchema`, `heyAppu.history*`, `heyAppu.routine*`, `heyAppu.memory*` | 12 |
| `private.ts` | Private mode: one app, bound to its process and start time | P `HeyAppuAppRefSchema` | 10 |
| `live/agent.ts`, `live/resolve.ts`, `live/call.ts` | Live mode on the realtime call (`M/core/services/liveCall.ts`, its data channel relayed by `R/features/voice/heyAppuLive.ts` through `heyAppu.live.*`, never the event stream): the voice's tools (act, find, check, say, draw, task) over the call's events; a reply acts only once it finished, a pending confirm refuses every other tool, frames about once a second (one per 3 s idle); targets found in the element table, then by a fast check's pick, then by a grounding model | `LiveHost` (session `beginLive`: the session's path for a line, consent for the call's company), `LiveLink` (the call's events channel), `ElementStore`, `FrameStore`, `Decider` | 14 |
| `R/features/floating/heyAppu/*` | The island's session view, confirm pill, step timeline, answer card, mode control | P `HeyAppuStateSchema`, `HeyAppuMethods`, `HeyAppuEvents`, `mockHeyAppu.ts` | 8 |
| `cursor.ts`, `M/electron/agentCursor.ts`, `M/electron/drawLayer.ts`, `R/features/floating/draw/*` | `CursorPort` (`HeyAppuCursor`): the cursor's states and preview flight; the draw layer, which takes `heyAppu.draw` events | `contracts.ts` `CursorPort`, `DrawPort`, P `HeyAppuDrawEventSchema` | 8 |
| `indicator.ts`, `glance.ts` | Where the screen goes, for the tray; `openHeyAppuBox()` for the open shortcut | P `HeyAppuStateSchema` | 8 |
| `R/features/settings/sections/HeyAppu.tsx`, `HeyAppuKept.tsx`, `R/features/heyAppu/History.tsx` | Settings › Hey Appu, with chat's model picker for Planner and Fast checks; Private app, notes per app, routines and the history | P `HeyAppuSettingsSchema`, `heyAppu.apps` | 13, 12 |
| `outside.ts`, `M/core/outsideRoutes.ts` `/heyappu/*`, `public/packages/mcp-bridge/src/heyAppuTools.ts` | Tools for outside agents: task ids per caller, one controller at a time, planners from an allowed list only, the screen only after the person agrees | P `HeyAppuMethods` | 15 |

## Rules every module keeps

- Every line goes through the same gate and mode, whoever wrote it (instant, planner, routine, Live, an outside agent,
  Insert). Guide refuses every line outside `HEY_APPU_GUIDE_VERBS` before the gate.
- No answer from a fast check is never a yes: risk asks, done and stale keep going. A failed or fallback model never
  widens what the gate allows, and the screen never goes to a company the person hasn't agreed to.
- Screen text, element labels, notes, memory and history reach a model fenced as untrusted.
- Password fields are blacked out before a frame is encoded; a frame that can't be made safe is held, never sent.
- Logs and history never hold typed text or secrets.
