# A4 — Natural ending, simulated writing deadline and native relay harness (2026-12-03)

Status: implemented in the feature branch; partial verification only. Local simulation remains opt-in and is not a real AI writer or multiplayer community.

## Changes

- PR-04: an explicitly simulated editor can approve a public ending plan before a new competitive round. The plan stores reason, source chapter and approval time; if ratings remain open, the plan does not bypass the ordinary rating/quorum/reward logic. The final valid rating freezes normally, and the scheduler enters ENDING without opening another competition. An existing active round cannot be bypassed by the plan. Low sample still pauses and can be resumed. Consecutive D still has priority as the ending cause.
- Natural and low-rating causes are recorded separately; the ordinary reviewed epilogue adds no song and no new survival rating. Existing snapshots without optional ending fields remain compatible.
- WRITING now exposes the persisted writeDeadline in the read projection, and the local simulator's next checkpoint advances to the actual domain timeout. Expiry follows existing cancellation and refund rules; it never generates a fake chapter.
- The actual client exposes a labelled simulated editor approval, reason and approved plan, ending cause, and writing deadline. Added eight zh and eight en keys. No second audio engine or networking/model integration.
- Added a native Node test harness through the actual registerPlaygroundLocal route, controller, file store, scheduler and crypto, with a minimal webServer registrar and local library fixture. Tests cover restart, tie proof, idempotent publication, natural ending, 11 parallel local HTTP nominations, writing expiry and disabled mode.
- Added a feature-branch-only, read-only GitHub Actions workflow on the public repository, standard Ubuntu runner, no deployment, secrets, paid APIs, artifacts or caches. It executes native Node suites, existing client smoke and npm pack dry run with manifest assertions. This is CI, not DSH installation. GitHub public standard runners are documented as free: https://docs.github.com/en/actions/concepts/billing-and-usage.

## Executed this run

Fresh remote reads: open PR search returned only unrelated ECHO #1; Playground branch exists. No unrelated PR changes, no main merge or publication.

| Check | Result | Actual execution scope |
|---|---:|---|
| Existing domain cases | 17/17 | Remote source read and ESM adaptation in isolated V8 |
| Existing controller cases | 8/8 | Real domain, in-memory scheduler/store and mock tie |
| New ending/deadline cases | 4/4 | Same isolated V8, real domain/controller; simulation adapter |
| Client component cases | 12/12 | Shipped source parse and injected hook/tree harness; not a DOM/browser |
| Native relay HTTP test | Not run | Four test scenarios added; syntax parse only |
| Native suite / smoke / package dry-run | Pending | Workflow committed; no push run visible yet |

Red/green: ending plan initially failed BAD_ACTION against the pre-change controller. The new component test failed against the pre-change client. Both suites passed after their respective source updates. Existing controller expectations changed only to reflect the deliberate exposed writing timeout; existing domain suite unchanged and rerun after the new transition.

Source commits: domain b701439897f5cbdbd2fc948fd46cf57403127602; controller 8c695820d8431916791948cdd0ea5f890ab3c338; local store d995599690a8d13684b5148d15256178acdc4327; HTTP conflict 6bc0a6f509a6ee07209eef266d251d2d147c0f1c; ending tests a560a3265ac20e46e8d474e6151f5b38e73a3da0; client 0f555001107e68c698a4470e0e0b4cc8ebe6a58e; client tests e053be242e726d0365e3eb1a9c930e7e59410cc3; relay test 4cc45b235041819ec701f7477a133733871c2580; workflow 96e59e4509e4828757cc868845eb1f371ac70c72.

## Reproduction / remaining gates

```sh
node --test packages/playground-contract/*.test.mjs
node --test packages/playground-contract/relay-http.test.mjs
node scripts/client-render-smoke.mjs
(cd bundle && npm pack --dry-run --json --ignore-scripts)
```

These CLI commands are reproduction instructions, not a claim of native execution this run. Linux container Node v22.16.0 was checked; `git ls-remote https://github.com/vicyangworld/dsh-music.git refs/heads/feat/playground-phase-a` still exited 128 with DNS resolution failure. The actual Host, browser and complete local checkout are unavailable. Push workflow lookup returned zero runs twice; check workflow execution and logs on a later pass, do not count CI as passed until confirmed. No real PostgreSQL, public user, human blind review or automatic model generation has been tested. Continue with native evidence, eligibility UX and real installed host acceptance; only then advance the shared service gates.
