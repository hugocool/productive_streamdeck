# Manual testing on real hardware

## Standalone trial · unavailable pins

Use an isolated enrollment with disposable windows. From Home, add a second tab to the middle trial window. Leave it open. Within one idle check, the Shop shortcut should disappear from both pin rows. Check that the other pins stay put and that Previous cannot target Shop. Work → Library should show a dim warning for Shop. Verify no workspace change and no window or tab loss. Restart the controller and verify the same shortcut stays unpinned. With the original exclusive membership restored, reopen Work and explicitly pin the Library entry. Check that a temporary manager outage hides keys without clearing slots. Keep this trial separate from the legacy global stash steps below.

Checklist for validating the deck end to end. Automated coverage lives in `test/`; this is the part that needs AeroSpace, three monitors, and the Stream Deck. Record failures as evidence on the relevant tracker ticket (see map #2, ticket #4 for the current "what breaks" pass).

## Key map today (MAIN layer)
- Key 0: START (IDLE) / PAUSE (RUNNING) / RESUME (PAUSED). Needs `selectedTaskId`; the deck assigns one if missing.
- Key 1: STOP while RUNNING or PAUSED; RESUME (pop `stash@{0}`) when a global stash exists.
- Key 2: toggle the VIEW layer (ignored while RUNNING).
- Key 5: AI pulse indicator (`GET /agent-done`).
- Keys 10–14: Microsoft Edge shortcut row, shown only while Edge is visible.

VIEW layer: key 0 NEW (`adhoc-NNN`, checked out), key 1 PREV, key 3 NEXT, key 4 ESC, key 2 page indicator, keys 5–14 tasks. Tap a task = select + checkout, back to MAIN. Hold = detach its windows to `inbox` and drop it from the registry.

Lifecycle semantics: START stashes ambient windows and checks out `task:<id>`; PAUSE stashes task windows and pops ambient; RESUME stashes ambient, checks out, pops the task stash; STOP stashes task windows, pops ambient, records `lastStopStashId`. Hold is the same intent at a stronger intensity; a layer is a different category of intent (ADR-0003).

## Prerequisites
- AeroSpace running with the rendered config (`npm run aerospace:sync`, then reload AeroSpace).
- Stream Deck connected; `npm run check:deck` lights keys and lists workspaces.
- `native/keysender` built (`npm run native:build`) and granted Accessibility + Input Monitoring.
- Controller running: `npm run dev`. Note the port it prints; it must match `.streamdeck-port`.

## 1. Dry run produces plans
1. Start with `DRY_RUN=1 npm run dev`.
2. Press STOP (key 1), then RESUME (key 1).
3. `debug/last-plan.json` contains `move-node-to-workspace` and `summon-workspace` steps; `debug/last-exec-log.json` shows every mutate step `skipped: true`. No window moved.

## 2. Global stash and restore
1. Run without DRY_RUN. Spread windows over all monitors.
2. STOP: windows disappear, each monitor shows `blank-<monitorId>`.
3. RESUME: windows return to their original workspaces and the original visible workspaces return.
4. STOP twice with different layouts, then RESUME once: the newer layout restores first (`stash@{0}`).

## 3. Task lifecycle
Requires `selectedTaskId` in `state/appState.json` (the deck assigns one on first run; VIEW layer can pick another).
1. START (key 0): non-task windows go to `STASH`, `task:<id>` is summoned, `appState.json` shows `RUNNING` with `ambientStashId`.
2. PAUSE (key 0): task windows go to `STASH`, ambient view returns, state `PAUSED` with `pausedTaskStashId`.
3. RESUME (key 0): ambient stashed, task summoned, task windows restored, state `RUNNING`.
4. STOP (key 1): task stashed, ambient restored, state `IDLE`, `tasks.json` has `lastStopStashId`.
5. Persistence: START, PAUSE, quit the controller, restart, RESUME. Task windows restore.

## 4. Task primitives without the deck
Against `dist/` after `npm run build`:
```bash
node -e "const {RealRunner}=require('./dist/adapters/aerospaceRunner');const a=require('./dist/core/taskActions');const r=new RealRunner();(async()=>{await a.checkoutTask('demo',r,{dryRun:true});await a.trackFocused('demo',r,{dryRun:true});await a.trackVisible('demo',r,{dryRun:true});await a.untrackFocused(r,{dryRun:true});})().catch(console.error)"
```
Expect `summon-workspace task:demo`, `move-node-to-workspace --window-id <id> task:demo`, and `... inbox` in the plan. With `dryRun:false`: checkout moves no windows; trackFocused moves only the focused window; trackVisible never steals from another `task:*` workspace; untrackFocused lands the window in `inbox`.

## 5. VIEW layer
1. While IDLE press key 2. Keys 5–14 list tasks; key 0 NEW creates `adhoc-NNN` and checks it out; keys 1 and 3 page; key 4 exits.
2. Tap a task: it is selected and checked out, and the deck returns to MAIN.
3. Hold a task: its windows move to `inbox` and it disappears from the list. No window closes.
4. While RUNNING, key 2 does nothing.

## 6. App row and callbacks
1. With Edge visible, keys 10–14 show the Edge row; pressing one sends the shortcut to Edge and focus does not leak elsewhere. Hide Edge; the row disappears on the next `/aerospace-event`.
2. `curl localhost:<port>/agent-done` pulses key 5 for ten seconds.

## Artifacts to attach to a failure
`debug/last-plan.json`, `debug/last-exec-log.json`, the controller's console output around the press, `aerospace list-windows --all --format '%{window-id}\t%{workspace}\t%{app-name}'`, and macOS + AeroSpace versions.

## Standalone controller · App layer

Tap the bottom-right App key to latch or hold to borrow. Its active label names the foreground profile. Tap again to leave. Spotlight stays on the top row. While dictating, finish or cancel before cycling.

| Middle row | Action |
| --- | --- |
| First two keys | Edge tab picker, new tab or VS Code file picker where supported |
| Next app | Step through distinct apps in the current arrangement. Return to the frontmost eligible window for each app. |
| Next win | Step through individual eligible windows from left to right, then top to bottom, wrapping at the end. |

The default bottom row follows focus. In a disposable Edge window, open two tabs and visit two distinct pages in the first. Tap Back to return to the first page. Hold App and press the same key to go Forward. Release App. Tap Next tab and Prev tab to visit the second tab and return. Hold App and tap Find to focus page search. Release App and tap Search. Confirm the original tabs remain and the new tab accepts a query. Repeat after changing apps and verify that stale key images cannot trigger Forward in another app.

Try Search and Switch in Slack, Find and Commands in VS Code, or Find and Actions in Figma. The full table lives in src/appProfiles.ts. App shortcuts assume default bindings. Unknown apps and Bitwarden have no local actions. Bitwarden is excluded from cycle targets.

1. With two windows of one app, Next app reports Only app. Next win twice should restore the starting window.
2. With two apps visible, press Next app. Check the lit profile name before testing the local search. Check that Spotlight stays global.
3. Park a different workspace. Check the active workspaces before and after cycling. Only windows that macOS reports onscreen with at least 64 by 48 points of overlap qualify. Minimized windows and parked edge slivers stay out. Covered windows can qualify.
4. Cycle during a layout transition. If the source or target changes between snapshots the key reports Failed. Confirm no task launched and no window was relocated or closed.

## Local Talk on the standalone controller

Place the caret in an editable field. Tap Talk, wait for Stop, speak, then tap Stop. Holding Talk until the end of speech also works. Cancel discards the session. System changes the local EN/NL model. The helper uses the original foreground process and accessibility element, including on native fullscreen Electron windows. It checks both again before insertion. It never uses the clipboard.

Run `build/dictation --check-target` to validate the focused control without recording, reading text or inserting it. **No field** means the app exposes no writable selection. **Protected** blocks secure input. **Moved** means the original target could no longer be verified. **No speech** means the decoder found no words. **Mic error** means the audio path failed. Tap Talk again after addressing the cause.

## Media routing

### Holding Play (#29)

Use disposable windows with the test controller on an isolated Mac. Confirm ordinary manual focus is stable before beginning. Record source and target by window ID and process ID only.

1. Put two editor windows on different screens and play music in a visible player. Start in the second editor. Tap Play twice. Each release should toggle playback once, with focus unchanged.
2. Hold Play past 360 ms. Confirm the player comes forward on its current display and audio continues. Release. Verify the second editor has focus, even if the first editor belongs to the same process. Repeat.
3. During a hold, click the first editor. Release. Confirm the first editor remains focused. Repeat after changing focus while the player is still being identified. Verify there is no delayed jump.
4. Try a paused player, no player, a minimized player and an ambiguous browser session. Check for no focus movement and no playback command on a hold.
5. Test release during a slow lookup and a disconnect during a hold. Check that no later command takes focus. Confirm a fresh tap works after reconnecting.
6. Confirm all display assignments, workspace pins and Previous are unchanged. Record native fullscreen and multiple displays separately. Stop if ordinary clicks start returning to a different window (#25).

### Playback and volume

1. Play Spotify through a Connect speaker. With the editor focused, press Softer. Check the speaker and Mac levels separately. Restore the original speaker level.
2. Start a video in a browser. With the browser focused, pause and resume. Confirm Spotify keeps playing. A seek or track action unsupported by the media session must not skip the Spotify track.
3. Switch focus to a playing Spotify window. After controlling it, return to an editor and verify the last controlled player wins. Mac mute must remain labeled separately.

In VS Code, test an empty editable composer with a short English phrase and then a Dutch phrase. The helper posts Unicode keyboard events to the original process because Electron can accept a selection write without updating its editor. Line breaks become spaces. No Return key is sent. **No insert** means the helper could not verify a selection change. Inspect the field before manually retrying. `DECK_TALK_DIAGNOSTICS=1` logs key transitions, state and helper exit codes only.
