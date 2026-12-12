# Productive Stream Deck

A Node.js/TypeScript controller for a 15-key Elgato Stream Deck on macOS. It drives the [AeroSpace](https://github.com/nikitabobko/AeroSpace) tiling window manager so that switching between projects across several monitors is a key press, and never closes a window. A small HTTP server lets agents and scripts poke the deck.

- Agent and contributor instructions: [AGENTS.md](AGENTS.md) (loaded by Claude Code through [CLAUDE.md](CLAUDE.md))
- Vocabulary: [CONTEXT.md](CONTEXT.md). Decisions: [docs/adr/](docs/adr/)
- Plan and open decisions: [GitHub issue #2](https://github.com/hugocool/productive_streamdeck/issues/2)
- Manual test checklist: [docs/manual-testing.md](docs/manual-testing.md)

## Standalone controls for a 15-key Deck

On macOS 26 with Xcode 26 command-line tools, run these from the checkout. Use one controller at a time.

```bash
brew install media-control
media-control test
npm ci
npm run build:deck
npm run deck
```

The standalone process drives the USB device locally. It works independently of the HTTP server and task providers. Ctrl+C releases the Deck. To omit the speech helper run `npm run build`, `npm run build:controls` and `npm run build:arrangement` separately.

| Row | Home | Rightmost key |
| --- | --- | --- |
| Universal | Talk, Spotlight search, play/pause | System shows volume, mute, EN/NL, transport, brightness and sleep |
| Work | Four pins in the enrolled trial, otherwise saved views | Work expands to all 15 keys in the trial |
| App | Browser history and adjacent tabs, editor tabs, or meeting mic and camera | App adds Tabs in Edge and New tab or Find where supported |

Tap a rightmost key to latch its layer. Tap again to return home. Hold for 360 ms or press another command while holding to borrow that layer. Release to return to the previous layer. A green key marks the active layer, tab or view. Unassigned and unsupported keys stay dark. Search uses the macOS Command–Space shortcut and checks that Spotlight has a visible window and keyboard focus in its search field. The shortcut must be enabled and the controller needs Accessibility access. Repeated presses leave a focused search field open. On System, Dim and Bright adjust each supported display by one sixteenth of its range, clamped to hardware limits. These keys use the dynamically loaded macOS DisplayServices interface. The available controls depend on the display driver and macOS version. Hold Sleep 2s for two seconds to put the Mac to sleep. Releasing early or changing layers cancels the hold.

**Audio and search**

Play, Previous track, Next, Softer and Louder resolve the same target. Among playing apps the focused player wins, followed by the last one controlled, then Now Playing. A deliberate Deck pause keeps that player available to resume while it stays focused. Play briefly displays the chosen app. The pressed volume key shows the level.

**Tap Play** to toggle playback on release. **Hold Play for 360 ms** to bring the playing app forward where it already sits. Release to return to the exact window you were using. If you choose another window while holding, it keeps focus. A hold leaves playback alone, even when there is no eligible player.

The player needs one identifiable window on the current displays. Hidden or minimized windows, other Spaces and ambiguous browser windows are skipped. The Deck neither selects a browser tab nor launches an app. This gesture restores keyboard focus only. A window brought forward on another monitor can remain visible there. Workspace pins and Previous stay unchanged.

Spotify, Music and VLC use their own controls. Spotify desktop can control a Spotify Connect speaker. Its reported volume can differ from the speaker's by a point. Browser sessions and other players use the Mac output for volume in five-point steps, labeled Mac. Mac mute always controls the system output. Media commands without a matching supported Now Playing session fail without retrying another player. With no player, Softer and Louder adjust the Mac. The controller reads the local media session on each command and discards track metadata. It uses Homebrew media-control at the standard macOS prefix and requires macOS Automation access for direct players. Run media-control test after macOS upgrades.

Spotlight remains global. App → Find targets the focused app. Set `DECK_DIAGNOSTICS=1` for local button and audio diagnostics.

### Optional AeroSpace trial

Home shows workspaces 1, 2 and 3. Its enrolled editor can be on any of those displays. Recalling an already visible Home does nothing. Native fullscreen windows are excluded from explicit AeroSpace focus restoration. Shop shows the three dedicated FF-Shop workspaces, then focuses the first test window. Previous alternates between the last two arrangements, including unpinned ones. The green key refreshes at startup, on entering Work and on Deck recalls. Calendar updates read local files independently. If the manager is unavailable, Work off hides pins and switches but still opens calendar previews, Stay and Remind. Opening Work checks availability again. Previous resolves against a fresh snapshot on press. Next app and Next win use macOS visible window identities and Accessibility, without calling AeroSpace. When a BlockAgent offer is pending the Work key reads Next up. Tap it for Stay, Remind and Stash. Stash accepts the offered switch and keeps the previous windows open. There is no archive or auto-close. The panel and Deck share a single expiring local response token.

#### Work on the whole Deck

Tap Work to latch the expanded controls, or hold to borrow them. Return takes you back to the main controls. All 15 keys belong to this layer until you leave. The main view keeps Previous on the fourth key of the top row.

| Row | First four keys | Last key |
| --- | --- | --- |
| Top | Four fixed pins | New |
| Middle | Current and upcoming prepared calendar blocks, four at a time | Return |
| Bottom | Previous, Save or Save as, Edit, More when needed | Library |

Tap a pin to recall the arrangement. Hold it for 650 ms to change its name, icon or slot. Tap a dim New key to create a workspace for that slot. Hold an empty key to move the current pin there. The library lists every saved arrangement, nine per page, including any displaced by a new pin. Hold a library entry to pin or edit it. Selecting Unpinned keeps its windows and its library entry.

**Unavailable workspaces.** At startup and when you press Work, the Deck checks the saved monitor mappings, enrolled window identities and the dedicated Edge session. Recall rechecks the target before switching. While Shop or a copy is pinned, a separate local check looks for browser membership changes every five seconds when idle. This timer never calls AeroSpace. A confirmed mismatch such as a second tab in an enrolled Shop window clears the affected shortcuts, leaving their slots free. The Library retains the arrangement with a dim warning icon. Previous skips unavailable destinations. No tab or window is closed, moved or adopted.

To restore a shortcut, resolve the underlying mismatch, open Work again and hold the recovered entry in Library to select a pin position. It stays unpinned until you choose a position. A temporary outage, incomplete window list or disconnected display hides affected keys while preserving saved slots. Work checks them again. A missing or replaced trial browser session may require fresh enrollment.

**New** opens a Mac dialog with ten icons and a nine-character name. Save current remembers the visible AeroSpace workspace on each display plus the focused window ID and process. Two names for the same live workspaces share their layout. Start empty creates and verifies three persistent workspaces in the background. Select the new pin or Library entry when ready to switch. When you combine one or two Shop desktops with ordinary desktops, Save current includes each selected test window with all its tabs. Only the original enrolled window may occupy each shared test desktop. The complete Shop task retains its separate session and single-tab requirements. A native macOS full-screen Space can stay in front of an empty workspace. The controller leaves it alone. Save updates the focused window for a custom arrangement. Home and Shop offer Save as to preserve the original test identities. Metadata is local to `state/arrangements.json`. This spike does not clone application state or rebuild closed windows.

Amber calendar keys preview the start time and short name. Tap to see the end time, then tap again for the name. The feed covers today's mapped shopping event and prepared briefs. Empty positions remain dark. A live handoff puts the offered block first with a border and shows Stay, Remind and Stash below. Only Stash accepts the switch. Expired and stale preview data is hidden.

This experiment uses Node 22+ and one running session. To provision a test, copy `config/trial-aerospace.toml` to `state/trial-aerospace.toml` and launch AeroSpace with that absolute `--config-path`. The profile floats existing windows. Only assign the three verified test window IDs to FF-Shop-1, FF-Shop-2 and FF-Shop-3 and set their layout to tiling. The numbers follow the display order from left to right. Do not start a second window manager or use global application routing rules.

If a click in one native fullscreen window pulls focus to a different display, compare the actual display with `aerospace list-windows --all --format '%{window-id} %{monitor-id} %{workspace} %{window-layout}'`. A stale monitor mapping can survive disabling and enabling AeroSpace. A fresh launch with the floating trial profile discovers the current window geometry. Park the dedicated test browser before a restart and verify the three Shop workspace memberships again afterwards. Leave everyday windows where they are. Never restart the manager in response to a calendar poll or a click.

Save a private `state/edge-trial.json` with these local identities. Never commit it.

- `session` is the browser WebSocket pathname from the dedicated BlockAgent Edge process on loopback port 9333. `eventId` binds a calendar occurrence.
- `windows` holds three entries with the browser's targetId, windowId and original bounds (left, top, width, height). These IDs differ from macOS window IDs.
- `layout` holds homeId and homePid for the original VS Code window, shopPid for the dedicated Edge process, shopIds for its three **macOS** windows and monitors for the three exact monitor names in display order.

The switcher checks identities, the active profile and monitor assignments. Browser access is read-only. Adding a tab or restarting Edge invalidates Shop. Home can still work independently of the browser. A changed layout, closed Home window or new session needs a fresh enrollment. When a switch fails partway through, the controller attempts to restore the previous workspaces and focus. To leave this mode return Home, remove the private enrollment and restart the controller.

**Work without an enrolled trial.** While AeroSpace is running, arrange existing workspaces on the monitors. Tap Work and a Save key. Confirm the label in the Mac dialog. Recalling a slot shows those workspaces and restores monitor focus. A slot stores references to live workspaces. Window contents and tiling follow those workspaces. A missing workspace or changed monitor assignment prevents recall. Offline retries the connection. State lives in `state/deck-views.json`. With `DRY_RUN=1 npm run deck`, recall writes the plan and skips changes. Other effects are disabled.

**App.** Bring the app to the front. Edge, Chrome and Safari have browser controls. VS Code has editor navigation. Zoom and Teams expose mic and camera toggles when foregrounded. The helper needs macOS Accessibility permission.

**Edge navigation.** The bottom row is Back, Search, Prev tab, Next tab and App. Search opens a new tab for Edge’s configured search engine. Hold App for Forward and Find in the same two positions. Tapping App latches that alternate row. Navigation uses the focused Edge process and its enabled menu commands. A disabled command, ambiguous match or change of focused window during lookup fails without sending a second shortcut. Edge can leave Forward disabled after an in-page link. Spotlight remains on the top row.

**Edge picker.** Tap App then Tabs and grant Automation access if asked. Eight numbered titles appear per page. Tap a title to select it, the page counter to refresh, or Back to leave. Titles are rendered locally. Check the titles carefully when multiple Edge processes are running. The picker uses a separate Automation route that can return a different window.

**Speech.** Run `build/dictation --probe` to check macOS English (US) and Dutch (Netherlands) on-device dictation models, microphone and Accessibility permissions. Install the two dictation languages in macOS Keyboard settings and grant permissions to the launching app if required. `build/dictation --authorize` requests microphone permission. Tap Setup to recheck. Select EN or NL under System. Focus an editable text field, tap Talk and wait for the red Stop key. Tap again to finish or hold Talk and release to finish. Cancel discards speech. Capture ends after two minutes. Text goes directly to the original focused field. Secure fields and apps without writable Accessibility selected text are unsupported. Run `build/dictation --check-target` to check the original field without capturing speech. See docs/manual-testing.md for field and microphone errors. Local file checks use `build/dictation EN --file sample.aiff` or `NL` and print the test transcript.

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
