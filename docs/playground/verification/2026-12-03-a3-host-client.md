# A3 · Playground Host / Client integration — 2026-12-03 (JST)

Status: **offline implementation integrated into the actual bundle; partial verification only**. The Host simulator is opt-in (`config.playground === true`). No production community, automatic model generation, publication or paid service is enabled.

## Changes

- The canonical domain, crypto and local store implementations now live in `bundle/host/playground/` (JS modules covered by the existing npm `host/**/*.js` manifest). The original `packages/playground-contract/*.mjs` entry points are re-exports, not duplicate implementations.
- `bundle/host/main.js` registers and disposes the isolated `/dsh-music/api/playground/local` endpoint. When disabled or not started, GET does not initialize a snapshot. The explicitly started simulation uses its own local data subdirectory.
- The controller accepts a finite set of simulated identities, explicit fixture IDs or an explicitly selected existing library recording ID, and a narrow action whitelist. It does not accept arbitrary operator commands, arbitrary song metadata, URLs, or file paths. Selected local metadata stays in the local simulation. Local IDs are **not** canonical MusicBrainz recording verification; duplicates across different copies remain a later matching task.
- The actual single-file client has a Playground navigation entry and a responsive editorial reading view with chapter navigation, soundtrack, ratings, ten-slot candidate indicator, nomination, vote, winner/tally proof, Echo wallet and recent ledger, manual simulation controls, contribution history, pause and epilogue. Existing local playback is invoked by the injected player.playTracks; fictional recordings are not playable. No second audio engine was created. zh/en keys are integrated into the existing locale dictionaries; further locale and actual visual QA are pending.
- The UI is expressly labeled offline simulation and manual chapter writing. It cannot masquerade as a public community or an AI writer.
- Fixed a lost-response defect discovered in the new controller: a replay of successful manual publication/cancellation used to fail the pre-dispatch round-state check. The expected round ID is now validated within the domain dispatch **after the persisted idempotency lookup**. Same-key replay does not append another chapter or refund twice. A different key with a stale round remains rejected.

## Source identification

Base `main` at inspection: `1a888c439909026b5d804733af935cd78254f30b`. Pre-evidence branch commit: `e1ef4dece22aa3f6e5dc760ffcb69e7bfa7d69d5`. Branch comparison before writing this report: 36 ahead, 0 behind. The open PR search returned only unrelated ECHO #1; it was not modified. No main merge or npm release.

| Path | Git blob SHA |
|---|---|
| bundle/client/index.js | ddf8748c90146ba08c4bb54946c022cdaafb538b |
| bundle/host/main.js | 15c75f918d72b1267cc1a602aadd17b2fd5723c0 |
| bundle/host/playground/index.js | b17c2a31fafd77100f4f6fb6a1d061a55cbc8c41 |
| bundle/host/playground/domain.js | 00413c98cefbf3395e6db836b95526199ce55f1c |
| bundle/host/playground/tie.js | c27cd0a4f7e2334f27c843ff57b44781269d6b44 |
| bundle/host/playground/local-store.js | b4d0384556e436478d4ac0b59b159c3d9714c0f3 |
| bundle/host/playground/controller.js | 45aacb85d3bb92a8c9a61c6dd7bd4534b59278b9 |
| bundle/host/playground/http.js | d8e98565962effd022058bbb0f29520fe2183d20 |
| packages/playground-contract/controller.test.mjs | 89c9947a00954e795125a0c52a3b95127e4f6e05 |
| packages/playground-contract/client.test.mjs | 3210770b13a3330582fe3aa34d0740f51670b325 |
| packages/playground-contract/http.test.mjs | 400594512737c0343e5be4112da987a4a28587d3 |

## Executed evidence

### 1. Actual Node.js HTTP transport (Linux, Node v22.16.0)

A temporary directory reproduced the package-relative paths for the exact route and test source. Ran:

```sh
node --test packages/playground-contract/http.test.mjs
git hash-object bundle/host/playground/http.js packages/playground-contract/http.test.mjs
```

Output: 4 tests, 4 pass, 0 fail, 0 skipped. Git blob hashes printed by the command matched the remote HTTP route and test above. This used a real Node HTTP server on loopback and fetch, with an injected fake controller. It verifies GET projection/no-store, write-header/cross-origin rejection, method/type/JSON/32 KiB body checks, same-origin writes and sanitized failures. It does **not** establish the actual DSH custom-scheme proxy origin/header behavior or full Host/controller/store integration.

### 2. Exact remote domain/controller/client source executed in V8

GitHub source strings were fetched from the branch and executed in an isolated JS runtime. ESM exports/imports were adapted in memory to call the same functions. The controller tests used the actual domain functions, a deterministic test tie adapter and an in-memory store/scheduler adapter. Client tests extracted the actual PlaygroundView from the shipped single-file client and used a stateful React-hook/tree test harness, injected player and fetch; no browser layout or real React Host runtime was involved.

| Suite | Result | Scope |
|---|---:|---|
| Existing domain cases rerun | 17/17 | Pure rules incl. 42-round wallet, long-history ratings, cooldown and settlement |
| New controller cases | 8/8 | Disabled/lazy mode, allowlist, checkpoint, valid identity, local metadata, vote, publish/cancel replay |
| New shipped client component cases | 10/10 | Full script parses, route/nav, opt-in, rating, nomination, voting, local player injection, retry key, manual publication, text safety, sealed/stale actor, zh/en literal keys |

Red/green evidence: the local recording test initially failed with UNKNOWN_FIXTURE_SONG before the narrow resolver was implemented. The publication-replay test initially failed with STALE_ROUND before the check was moved to the domain after idempotency lookup; the final controller and existing domain cases passed.

### 3. Existing player / client smoke regression (adapted runtime)

The existing repository test `scripts/client-render-smoke.mjs` (blob `99fc6fd53df5692802f68afa90dc66eacb35bfb6`) was executed with its original assertions and fixtures against both the main client blob `8892a9bd495dd12bb35fe50fe5e92fec60b1dbcc` and the Playground client blob above. Since the Git clone remains blocked, execution was **not** the ordinary Node CLI command. The connector-fetched scripts ran in V8 with a file map for source files, a vm/runInContext adapter, URL and TextEncoder shims, and captured process.exit/console output; real asynchronous timers were used. Host source reads for reco/index.js, liked-sync.js and likes.js were provided from the branch (unchanged relative to main).

- main baseline: exit 0, **420/420 PASS**, no FAIL lines.
- Playground branch: exit 0, **420/420 PASS**, no FAIL lines.

This is a useful same-harness regression comparison, not a claim of the unmodified Node runner, actual browser rendering, real playback hardware, or installed DSH Host verification.

### 4. Prior evidence retained, not rerun as a unified suite

Previous verification records `2026-12-02-a2.md` and `2026-12-03-a3-local-store.md` report 6 crypto tests and 10 Node storage/crash tests. Those were not rerun in Node after the relocation in this iteration. The canonical tie source is byte-identical; local-store only changed its domain/tie import suffixes; the domain has the explicit round-binding fix. Full module import and store/crypto regression remain required.

## Reproduction commands in a complete checkout

```sh
git switch feat/playground-phase-a
node --test packages/playground-contract/*.test.mjs
node scripts/client-render-smoke.mjs
cd bundle
npm pack --dry-run --json
```

The last three are **not claimed as executed in a complete checkout**. The current run only executed the exact HTTP test in Node, the 17 + 8 + 10 pure/isolated JS cases, and the adapted 420-assertion client regression on each revision. The glob was checked statically from bundle/package.json; full npm tarball contents are still unverified.

## Remaining exit gates

- Git direct access remains blocked: `git ls-remote https://github.com/vicyangworld/dsh-music.git refs/heads/feat/playground-phase-a` returned exit 128 / Could not resolve host: github.com. The GitHub connector remains functional.
- Real DSH config and route proxy contract, full Host startup/disposal, actual persisted complete relay through the endpoint, native Node full suites, npm packing/cold installation, real browser theme/narrow-screen/accessibility snapshots and actual local audio playback need validation. Do not infer them from the mock tree tests.
- Improve natural story completion, writing deadline simulation UI, rating/feedback controls and explicit nomination eligibility/error localization. Cross-recording deduplication is not yet production-quality.
- Phase B/C/D not implemented/accepted. No production identity, DB, concurrent shared-state transaction, live AI writer, 10-chapter human review, public sharing or production service.
- No external services, paid APIs or music-platform credential access added. No user local music data is uploaded. No merge or release.
