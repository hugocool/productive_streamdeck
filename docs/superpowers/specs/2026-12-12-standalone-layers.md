# Standalone Deck layers

The physical controller works locally with no account, scheduler or HTTP server. The first row offers on-device dictation when available, one launcher, play/pause and System. The middle row recalls saved views across monitors and expands to Work. The bottom row follows the frontmost app. Edge has history and adjacent tabs, a visual tab picker and new tab. Meeting controls belong in meeting apps. Use a single icon and at most two short words per key.

The right column expands System, Work and App. Tap to latch, tap again to exit, hold to borrow and release to return. A quick chord counts as a hold. Volume and mute live under System. Show current state, avoid actions on stale targets and give unsupported commands blank slots. Establish this behaviour before trying more gestures. Tab groups, spoken commands, work hierarchies and automatic staging are follow-ups.

The keyboard helper and the workspace planner own effects. Recall shows an existing workspace on each connected monitor and never relocates or closes windows. Saving captures a reference to the current view. An offline manager leaves other keys available. App actions must address the foreground app only. A picker selection resolves a stable tab identity in the original window. A running microphone has a visible stop control and local-only transcription in English or Dutch.

## Foreground profiles and local navigation

The App key opens a profile for the foreground application. Its lit label names the profile. The two rightmost middle actions step through distinct apps and individual windows across the visible arrangement. Next win includes other windows of the same app. The order stays stable as focus changes. No app is launched, no workspace is checked out, and Bitwarden has no profile or cycle target. Spotlight remains global. The lower left action searches within the focused app when supported. Deeper workflows come later.

## Media target

A single player selection owns play/pause, transport and volume. Among playing apps the focused player wins, then the last player controlled, then the current system media session. A deliberate pause keeps a resumable target while the user stays in that player. An open idle Spotify window must not claim browser controls. Use the running player's own volume when supported and make Mac output fallback visible. A failed direct action must not trigger a second command in another app. Mute is explicitly the Mac output control. Keep the current arrangement unchanged.

A temporary media arrangement remains a design question. Holding Play could isolate the media window and return to the exact previous focus, without toggling playback. Native full-screen Spaces require special handling.

## Constrained window management

This supersedes the requirement for AeroSpace workspace membership during ordinary app cycling. The Mac owns visible window navigation. The controller checks the source and destination against on-screen geometry, process and window identity, raises a single eligible window, and checks the result. AeroSpace handles only explicit workspace operations and a startup status check. Calendar reads do not call the window manager. Never reassert a saved focus when Home is already visible. Never direct AeroSpace to focus a macOS native fullscreen window.

## Pin availability

Only usable arrangements belong on shortcut keys. Confirmed loss of a required workspace, enrolled window or exclusive browser membership removes the affected shortcut without changing other slots. The saved arrangement stays in Library for explicit re-pinning. A temporary service failure hides the shortcut until revalidation. No pin is mandatory. Checking whether a destination can be recalled must never execute the planned switch.

## Edge navigation

For Edge this supersedes the lower-left search position. Back occupies the lower-left key. App puts Forward in that same position. Find, Prev tab and Next tab keep their positions on both rows. Dispatch these five actions through the active Edge process and check the focused window again before pressing a unique enabled menu command. Never activate Edge to make a key work. Workspace recall remains a separate explicit action.

## Blank workspace creation and browser search

Start empty creates a persistent workspace for each verified display. Keep the current view until an explicit recall. Save current can include one or two Shop desktops if each contains only the enrolled managed Edge window. This explicit choice saves whole live desktops, including any additional tabs. A complete Shop checkout retains its original browser session and exclusive tab checks. A fullscreen macOS Space is independent of the desktop under it.

In Edge, Search takes the second bottom key and opens a new tab for a web search. App exposes page Find in that position. The global launcher remains Spotlight.
