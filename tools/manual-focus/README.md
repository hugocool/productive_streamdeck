# Manual focus on native fullscreen displays

The installed AeroSpace 0.20.2-Beta callback can interpret a display mismatch as a request to bring forward the recorded workspace. This can override a click inside a macOS fullscreen window. The Deck trial profile starts paused to prevent this on the stock app. The profile only applies when selected with `--config-path`.

The candidate source patch removes the workspace focus request from the mouse-up callback. The callback still resets mouse manipulation and schedules a refresh. Explicit workspace commands are unchanged. Clicking a blank desktop on a different monitor no longer explicitly selects that monitor's workspace. The patch does not change window-close handling or correct the underlying display assignments.

## Reproduce without window access

Use Python 3.11+, Swift and a local AeroSpace checkout containing `1a8128c53b231bac7e46917468d50b4f15ad30f7`.

```sh
python3 tools/manual-focus/check.py /path/to/AeroSpace
```

The test extracts the original Swift callback from git, exercises it against simulated displays, applies the patch to a temporary copy and repeats. It covers a disabled manager, a matching monitor and three stale assignments. It expects three focus requests from the original and zero from the candidate. It checks the Deck profile separately. It never opens AeroSpace or posts input.

## Hardware verification still required

Keep the stock installation and live desktop untouched. On an isolated Mac with a separate build, check ordinary app clicks, blank desktop clicks, dragging, closing a window and explicit checkout across three screens. Include native fullscreen editors and a browser. Fail if a manual selection is overridden. Do not treat this callback test as proof that the full manager is safe to re-enable.

The patch is specific to the above revision. See [the upstream license](AeroSpace-LICENSE.txt).
