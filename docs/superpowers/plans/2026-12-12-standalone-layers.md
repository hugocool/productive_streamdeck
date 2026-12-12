# Standalone Deck implementation plan

**Goal** — run a three-row controller independently and exercise the tab picker on the same hardware.

- Test gesture transitions and implement pure key maps, with separate rendering and USB transport.
- Test and hook up Mac actions, local speech capability checks and non-destructive workspace plans.
- Add the Edge picker with identity validation and paging. Test stale selections.
- Verify with npm test, inspect rendered key images, check USB readiness and document launch and recovery.

## Foreground profile spike

- Exercise routing with the full set of Dock bundle IDs and simulated foreground changes.
- Test stable window and app cycling with hidden, duplicate-process and stale-window fixtures.
- Combine on-screen geometry with visible AeroSpace workspace membership and recheck before raising one exact window.
- Verify a reversible focus round trip, the regression suite and hardware readiness.
