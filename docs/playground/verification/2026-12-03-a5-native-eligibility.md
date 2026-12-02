# A5 — Native offline CI evidence and nomination eligibility

Date: 2026-12-03 (UTC+09). No release, external service, paid API, or main merge.

## Native CI evidence (previous A4 code)

- Commit: `96e59e4509e4828757cc868845eb1f371ac70c72`.
- Run: https://github.com/vicyangworld/dsh-music/actions/runs/46937631897 ; job https://github.com/vicyangworld/dsh-music/actions/runs/46937631897/job/143663289340 .
- Retrieved push-triggered run, job steps and decoded logs from GitHub. Run and all verification steps completed successfully. Logs identify the exact checkout, Node v22.23.5, npm 10.9.9. Job finished 2026-12-02 18:16:08 UTC.
- `node --test packages/playground-contract/*.test.mjs`: TAP tests 28, pass 28, fail 0, cancelled 0, skipped 0, duration 1745.203087 ms. Some test files report internal cases as a single TAP test; do not add historic counts to the TAP total.
- Native real-route relay: all four cases passed, including controller + disk store + crypto relay/restart/replay/natural ending, 11 simultaneous local HTTP nominations for 10 seats with no rejected-user charge, writing timeout refund, disabled route no snapshot. This is single-process local HTTP, not PostgreSQL or actual DSH routing.
- `node scripts/client-render-smoke.mjs`: 420/420 PASS. This is native Node running the existing synthetic render/assertion harness, not a real browser or physical audio test.
- From bundle: `npm pack --dry-run --json --ignore-scripts` plus explicit required-path assertions: "Required package files present: 78". No package published or installed.
- These results pertain to the exact CI commit above, not the subsequent A5 changes.

## A5 changes and evidence

- Domain source: a168d9df176bcf66f678944701338aa312ed87e5. Shared nomination gate projects actor-specific reason and remaining successful competitive chapters. Authoritative dispatch still checks membership, time, seats, prior nomination, cooldown, recording, reason and balance. Existing command error precedence preserved.
- Client: a284eccbb87e2926c9fe4971d1d6118c0c4df55d. Disables ineligible actions before submit, provides localized reason and cooldown count, disables visible duplicate recordings, keeps error feedback for races or server-only checks. Added seven zh/en strings each. No new network side effects; existing audio player untouched.
- Regression test commits: df8d87e3949d3dd3589626a7dde6fbbc1b3cefa7 and 83500fc1960a2c31b4ceb002b21cc4b1ddd76505.
- Red test: with a nominated actor who still has sufficient Echo, old component failed "second nomination must be disabled even with sufficient balance". After changes, actual component and domain source evaluated through a V8 adapter (ESM exports adapted to functions; synthetic React component harness). Domain 17/17, controller 9/9, client 13/13 (39 internal checks, not native TAP). Controller assertion confirms actor-specific eligibility without exposing candidate owner. UI covers repeat nomination, cooldown, insufficient Echo and visible duplicate choice. Full source syntax parsing is included in the client suite.
- A5 native CI lookup for 83500fc1960a2c31b4ceb002b21cc4b1ddd76505 returned no runs at time of review; do not mark these edits native-verified until logs arrive.

## Remaining

Actual DSH cold install, custom scheme request origin/disposal, real browser screenshots, keyboard/contrast/theme and actual local audio are not yet verified. CI has not verified shared service, real identity, canonical cross-provider recording identity, production concurrent transactions or AI writing. No public multiplayer or real model access is claimed. Only open PR observed was unrelated ECHO #1; no changes made there. Next: verify A5 native CI and add independent fixture-based Phase B transaction/service tests where possible, keeping opt-in and offline defaults.
