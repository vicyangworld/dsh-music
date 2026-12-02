# Phase A — local persistence and simulation evidence

Date: 2026-12-03 (JST).

## Deliverables

The original Playground PRD and TDD have been copied verbatim into this branch, not rewritten. Local Git blob hashes and GitHub contents API blob SHAs match:

| File | SHA |
| --- | --- |
| docs/playground/Playground_PRD_v1.0.md | d42a23dd858708372cdbcba4ae9b9ce2fcb18e14 |
| docs/playground/Playground_TDD_v1.0.md | c887b21cb9db7da98604bee8207f7ffbf290709c |
| packages/playground-contract/domain.mjs | f75388db02654681e7ebcaf86a5092976f0e3ee0 |
| packages/playground-contract/tie.mjs | c27cd0a4f7e2334f27c843ff57b44781269d6b44 |
| packages/playground-contract/local-store.mjs | fe702660d6092265f8601f844789a4273331c29c |
| packages/playground-contract/local-store.test.mjs | 694289bce349be391ac1db15ad7ff212349f9c13 |
| packages/playground-contract/local-store.crash.test.mjs | b0b51f2b8e60e3646709518df4e7672393631694 |

Implementation commit: 9820edd06d965d2fc9ec7f52ec355c336bce5b8d
Integration tests: 0bfe621df1fe8b06aceba6975865ecf3236020e1
Process-kill tests: 5ad8b158cd536bbc1cd8ef662164e805d4dd979d

## Implementation

The trusted, opt-in local simulator wraps the actual domain and Node cryptographic tie adapter. Its snapshot includes the domain state, revision, ledger, idempotency records, round secret, and independent simulated clock. Only public projections are exposed. Writes validate state and tie proofs, serialize into a checksummed versioned snapshot, fsync a private temporary file, rename in the same directory, and fsync the directory. A single-writer lock rejects parallel opens; a failed post-rename fsync returns COMMIT_UNCERTAIN and prevents subsequent operations until reopen. Replaying a committed idempotent request does not charge twice.

The controllable clock visits exact scheduled deadlines, using deterministic job keys. It does not simulate votes, approved writing, or production scheduler uptime. The batch is persisted before a successful response. The manual operator API and simulated-user API are separate; neither is an authentication boundary.

## Executed evidence

Environment: isolated Linux container; Node v22.16.0; Git 2.47.3. Complete repo clone was unavailable because GitHub DNS resolution failed. Relevant files were reconstructed locally from GitHub connector contents and checked by git hash-object against remote blob SHAs. These are actual local Node tests of matching source bytes, not GitHub CI or plugin host tests.

Command from packages/playground-contract (isolated directory with the matching files):

    node --test local-store.test.mjs local-store.crash.test.mjs

Final TAP summary: tests 10; pass 10; fail 0; cancelled 0; skipped 0; todo 0; duration_ms 294.209942.

- Actual domain + real crypto adapter across close/reopen in nomination, voting, and writing; check commitment, hidden seed, proof, exact-once publication and settlement.
- Corrupt snapshot fails closed instead of reinitializing wallet.
- Missing state, second writer, manual/user separation, backward clock, closed store rejected.
- Injected failure before rename retains old snapshot and permits a single retry.
- Injected directory fsync failure after rename fails closed; reopen resolves uncertainty by checking idempotency.
- Independent clock persists; rating insufficient extends then pauses.
- Writing timeout releases all holds, without fabricating a chapter.
- Three separate child processes were terminated by SIGKILL before rename, after rename, and after successful commit. Stale lock is intentionally not auto-stolen; after the test runner has reaped the exact child, the operator removes its lock and reopens. Each retry produces one JOIN ledger entry, balance 20.

Previously recorded A2 domain and tie checks: 17 + 6 = 23 passed (see 2026-12-02-a2.md). Ten new checks passed in this run. This is cumulative evidence, not a single full regression invocation.

## Remaining gates / limitations

- Trusted single-user simulator only. No real accounts, service clock, DB transactions, anti-abuse, remote sync, or AI generation.
- SIGKILL verifies process-crash behavior on this filesystem, not power-loss durability, filesystem portability or multi-process database recovery. The after-rename observation is not a guarantee of persistence across power failure.
- A stale writer lock requires an operator who has established no live writer remains. Do not delete locks by elapsed time; a real host lifecycle/recovery policy is still required.
- Private POSIX-style local directory is a prerequisite; cross-platform packaging/permissions and filesystem behavior remain untested. Snapshot checksum detects accidental corruption, not a malicious local writer; it is not an authenticated backup. Size limit is 16 MiB; growth/compaction, backup/restore and real host integration remain open.
- Simulation deadline replay is intentionally distinct from real server late-window cancellation.
- Actual plugin page, existing music singleton reuse, theme/i18n/accessibility, renderer/packaging/player regression are not implemented or verified by this change.
- Phase B/C/D, real shared DB concurrency, model access, continuous 10-chapter creation and independent human blind review remain open.

Scope check before this evidence commit: branch 13 ahead / 0 behind main (base 1a888c439909026b5d804733af935cd78254f30b), only docs/playground and packages/playground-contract additions. No merge, release, paid API call or upload of personal music data.

Next: inspect actual host/client extension boundaries and integrate offline store as an explicitly labelled local fixture-backed Playground entry. Keep the original player unchanged. Run real renderer and player regression once a complete checkout and host runtime are available.
