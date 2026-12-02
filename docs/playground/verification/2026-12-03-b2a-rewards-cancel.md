# B2a — daily Echo and reviewed round cancellation (2026-12-03)

## Verified previous baseline (B1)
- Run: https://github.com/vicyangworld/dsh-music/actions/runs/46957943688 ; job 143737525458, completed success.
- Actual checkout from job log: `66357ea86475461a6561395a300f178fcff79ee3`. Comparison to previous checkpoint `535e4b599fa32ea3e953e4df24a5592e44755a67` showed only two documentation changes.
- Runtime Node v22.23.5, PostgreSQL 16.16, actual command `node --test services/playground-db/core.test.mjs`: TAP tests 6, pass 6, fail 0 (one parent + five subtests), 1998.44955 ms.
- Verified 100 independent SQL nomination requests (max 24 concurrent connections), exactly 10 accepted, 90 ROUND_FULL with untouched wallets, ledger replay, unique ballots and audit, stale requests, eligibility, and rollback on outbox injection. Not 100 simultaneous authenticated HTTP clients.
- Existing open PR #1 is ECHO, not modified. Playground branch was at prior checkpoint before edits.

## New implementation
- Test specification commit `9233587d1f34df84a64a112a494497aabce7a679`.
- New forward migration `002_rewards_cancel.sql`, initial commit `6eaa7ff4dec5bee02975e2e4bff55e6c2ab77760`.
- CI changes `4b76b4732628c4422491d77d7823cfd33e4a02fb` apply migrations in order, execute test files sequentially (shared disposable DB).
- Added stale ballot revision and disqualified candidate checks in test commit `189cb897df8fbcd94569d1e9608f4007e7abd033`; migration binds reviews to exact candidate ID and ballot revision in `f32cbcc55ca5a8e7a92ebaa100f5a5236c3a1fd1`.
- Reward actions are globally scoped by user, kind and source; wallet row lock serializes all claims. Permanent ledger key uses Shanghai calendar day of authoritative behavior; at full capacity a zero entry consumes day; no delayed credit. Action replay with altered timestamp rejected.
- Cancellation takes explicit trusted operator and reason, classifies every ballot (including invalid reason), rejects stale review, locks wallets in UUID order, refunds only unresolved valid candidate holds, grants eligible vote rewards, writes immutable cancellation record and outbox atomically. Replays same payload return stored response; changed payload rejected.
- No new public endpoint, no production identity/auth or risk adjudication. The direct grant helper is trusted internal only, not callable by untrusted end users. Rating reward integration, normal publication settlement, durable scheduler, recovery policy and final audit controls remain outstanding.

## New test evidence status
- Real SQL tests authored before implementation; no native red run was observed (local PostgreSQL unavailable). Do not claim TDD red/green execution.
- New suite covers concurrent daily claims, Shanghai midnight boundary, cross-day duplicate action rejection, zero reward at cap, stale/incomplete review, invalid candidate reward, rollback on outbox failure, eight concurrent cancellation replays and ledger reconciliation.
- Local environment: Node v22.16.0 available; no psql/postgres, no direct git checkout (DNS lookup github.com failed).
- Native CI for `f32cbcc55ca5a8e7a92ebaa100f5a5236c3a1fd1`: https://github.com/vicyangworld/dsh-music/actions/runs/46969068351, job 143778270814. Actual checked-out SHA confirmed from log. PostgreSQL 16.16, Node v22.23.5. Both migrations applied successfully; real transaction test step succeeded. Actual commands: `node --test services/playground-db/core.test.mjs` (tests 6, pass 6, fail 0, 3361.176657 ms); `node --test services/playground-db/rewards-cancel.test.mjs` (tests 7, pass 7, fail 0, 2003.163765 ms). Total TAP 13 (11 subtests and 2 parent tests), all passed. At last job query the aggregate status had not yet refreshed from in_progress, but every step had completed successfully and the actual log confirms all tests passed. This is real SQL, not HTTP/host or production acceptance.
- Next: integrate finalized vote snapshot with tally, normal settlement only as part of atomic chapter/playlist publication; add rating transaction, scheduler and authenticated API. Actual DSH install and visual/audio evidence remain blocked by unavailable host. No paid API, deployment, main merge or npm release.
