# Productive Stream Deck

A Node.js/TypeScript controller for a 15-key Elgato Stream Deck on macOS. It drives the [AeroSpace](https://github.com/nikitabobko/AeroSpace) tiling window manager so that switching between projects across several monitors is a key press, and never closes a window. A small HTTP server lets agents and scripts poke the deck.

- Agent and contributor instructions: [AGENTS.md](AGENTS.md) (loaded by Claude Code through [CLAUDE.md](CLAUDE.md))
- Vocabulary: [CONTEXT.md](CONTEXT.md). Decisions: [docs/adr/](docs/adr/)
- Plan and open decisions: [GitHub issue #2](https://github.com/hugocool/productive_streamdeck/issues/2)
- Manual test checklist: [docs/manual-testing.md](docs/manual-testing.md)

## Standalone controls for a 15-key Deck

On macOS 26 with Xcode 26 command-line tools, run these from the checkout. Use one controller at a time.

```bash
npm ci
npm run build:deck
npm run deck
```

The standalone process drives the USB device locally. It works independently of the HTTP server and task providers. Ctrl+C releases the Deck. Run `npm run build` and `npm run build:controls` separately to use the controls without the speech helper.

| Row | Home | Rightmost key |
| --- | --- | --- |
| Universal | Talk, Spotlight search, play/pause | System shows volume, mute, EN/NL, transport, brightness and sleep |
| Work | Up to four saved monitor views | Work shows save buttons beneath the corresponding slots |
| App | Browser history and adjacent tabs, editor tabs, or meeting mic and camera | App adds Tabs in Edge and New tab or Find where supported |

Tap a rightmost key to latch its layer. Tap again to return home. Hold for 360 ms or press another command while holding to borrow that layer. Release to return to the previous layer. A green key marks the active layer, tab or view. Unassigned and unsupported keys stay dark. Search opens Spotlight directly. Volume changes by five points per press. On System, Dim and Bright adjust each supported display by one sixteenth of its range, clamped to hardware limits. These keys use the dynamically loaded macOS DisplayServices interface. The available controls depend on the display driver and macOS version. Hold Sleep 2s for two seconds to put the Mac to sleep. Releasing early or changing layers cancels the hold.

**Audio and search.** The top row opens Spotlight or toggles playback. System puts Softer, Louder and Mute on the middle row and Previous and Next at bottom left. Volume and mute use the default macOS output. The Mute key briefly shows the reported level or Muted. Rapid presses run in order, independently of window operations. Transport controls target Spotify if it is running and use the Mac media keys otherwise. A green flash acknowledges dispatch. macOS may ask for Automation access to Spotify. App → Find sends Find to the focused browser or editor. Set `DECK_DIAGNOSTICS=1` for local button and audio diagnostics.

**Optional three-window test.** On Node 22+ a local `state/edge-trial.json` replaces saved views on Home and Work with Shop, Stash, Pop and Switch. Shop and Pop restore the same three full-screen windows. Stash minimizes them. Switch toggles the group. Allow a few seconds for the macOS transitions. The file is provisioned locally for one BlockAgent Edge session on loopback port 9333. Set `session` to the browser WebSocket pathname and `windows` to three distinct entries, each with a CDP `targetId`, `windowId` and `bounds` containing left, top, width and height in screen coordinates. Keep this file private. The controller checks identities before changing windows. A browser restart, moving or closing a tab, or adding another tab to a test window invalidates the group. Remove the file and restart the controller to restore the normal view controls.

**Work.** While AeroSpace is running, arrange existing workspaces on the monitors. Tap Work and a Save key. Confirm the label in the Mac dialog. Recalling a slot shows those workspaces and restores monitor focus. A slot stores references to live workspaces. Window contents and tiling follow those workspaces. A missing workspace or changed monitor assignment prevents recall. Offline retries the connection. State lives in `state/deck-views.json`. With `DRY_RUN=1 npm run deck`, recall writes the plan and skips changes. Other effects are disabled.

**App.** Bring the app to the front. Edge, Chrome and Safari have browser controls. VS Code has editor navigation. Zoom and Teams expose mic and camera toggles when foregrounded. The helper needs macOS Accessibility permission to post keys. On Edge, tap App then Tabs and grant Automation access if asked. Eight numbered titles appear per page. Tap a title to select it, the page counter to refresh, or Back to leave. Titles are rendered locally. The picker validates the original process, window and tab before selection.

**Speech.** Run `build/dictation --probe` to check macOS English (US) and Dutch (Netherlands) on-device dictation models, microphone and Accessibility permissions. Install the two dictation languages in macOS Keyboard settings and grant permissions to the launching app if required. `build/dictation --authorize` requests microphone permission. Tap Setup to recheck. Select EN or NL under System. Focus an editable text field, tap Talk and wait for the red Stop key. Tap again to finish or hold Talk and release to finish. Cancel discards speech. Capture ends after two minutes. Text goes directly to the original focused field. Secure fields and apps without writable Accessibility selected text are unsupported. A Retry key indicates a failed session. Local file checks use `build/dictation EN --file sample.aiff` or `NL` and print the test transcript.

## Original lifecycle mode
- Lifecycle keys (START / PAUSE / RESUME / STOP) over a selected task, built on a recoverable stash stack: windows are parked in a hidden workspace and restored, never closed.
- A VIEW layer that lists task workspaces, creates new ones, and safely detaches windows to an inbox.
- An app row of Microsoft Edge shortcuts that appears only while Edge is visible, delivered through a native Swift key sender.
- Status endpoints on a local port: `GET /health`, `GET /status`, `POST /ping`, `POST /update`, `GET /agent-done` (pulses a key), `GET /aerospace-event` (refreshes app rows).

The next step, tracked on issue #2, replaces the task lifecycle with summon-only project switching and adds one script to boot and maintain the whole stack.

## Requirements
- macOS with AeroSpace installed (`brew install --cask nikitabobko/tap/aerospace`).
- Node 18 or newer (`.nvmrc` provided).
- A 15-key Stream Deck. Without one the HTTP server still runs.
- Xcode command line tools, to build the key sender.

## Install and run
```bash
git clone https://github.com/hugocool/productive_streamdeck.git
cd productive_streamdeck
npm install
npm run native:build      # Swift key sender; macOS will ask for Accessibility + Input Monitoring
npm run aerospace:sync    # renders config/aerospace.toml with a free port, writes .streamdeck-port
npm run build
npm start                 # or: npm run dev (rebuild + restart on change)
```

Copy or merge the rendered AeroSpace config into `~/.aerospace.toml` and reload AeroSpace. The `exec-on-workspace-change` hook in it must point at the port printed on startup.

`DRY_RUN=1 npm run dev` writes plans to `debug/last-plan.json` without moving any window.

## Testing
```bash
npm test            # builds, then runs test/runTests.mjs
npm run check:deck  # lights the deck and checks AeroSpace wiring
```

## Layout of the repo
- `src/` controller, plan builders, AeroSpace adapter, HTTP server
- `native/keysender/` Swift helper for app shortcuts
- `config/aerospace.toml` AeroSpace template; `scripts/` sync, dev, and install helpers
- `test/` unit tests on the pure plan builders
- `docs/` ADRs, manual tests, agent tracker config, parked notes
- `state/`, `debug/` runtime output, gitignored

## License
MIT
