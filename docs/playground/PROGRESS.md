# Playground V1.0 — implementation and acceptance tracker

Updated 2026-12-03. Scope: Playground_PRD_v1.0.md and Playground_TDD_v1.0.md. This is an execution ledger, not a release approval. No paid service, production identity, uploads of local music data, main merge or npm publication is authorized.

## Evidence and checkpoint

- [B2b frozen tally and winner lock](verification/2026-12-03-b2b-tally.md): migration 003 and real-DB integration test committed; run 46981282896 on 2f09ecfb1e55395671457d1cabc692386f06893a in progress. No pass claimed. Prior B1/B2a logs rechecked (13/13 TAP).

- [B2a reward and reviewed cancellation evidence](verification/2026-12-03-b2a-rewards-cancel.md)
- B1 native PostgreSQL CI run 46957943688 at 66357ea86475461a6561395a300f178fcff79ee3: 6/6 TAP (five subtests plus parent), PostgreSQL 16.16, Node v22.23.5; 100 SQL requests / at most 24 simultaneous connections, exactly 10 accepted. Not authenticated HTTP load.
- B2a migration + reward/cancellation tests and native CI submitted through f32cbcc55ca5a8e7a92ebaa100f5a5236c3a1fd1; run 46969068351 actual logs: migrations applied; B1 6/6 and B2a 7/7 TAP pass, 0 fail (11 subtests + 2 parents total); actual host not verified.

- [B1 PostgreSQL transactional core and A5 native evidence](verification/2026-12-03-b1-postgres-core.md)
- A5 native CI run 46949579412 on 83500fc1960a2c31b4ceb002b21cc4b1ddd76505: 28/28 TAP, 420/420 smoke, package dry-run 78 entries. Actual host still unverified.
- B1 private SQL schema + join/nominate/vote transactions, PostgreSQL test harness and CI service committed; native B1 tests passed. No HTTP/auth service deployed.

- [A5 native CI and eligibility evidence](verification/2026-12-03-a5-native-eligibility.md)
- A4 native CI on 96e59e4509e4828757cc868845eb1f371ac70c72: 28/28 TAP tests, 420/420 existing smoke assertions, package dry-run required paths present (78 entries). Real local HTTP relay/concurrency/restart cases passed. Run 46937631897; actual DSH host remains unverified.
- A5: eligibility gate + localized client reasons + duplicate selection protection committed through 83500fc1960a2c31b4ceb002b21cc4b1ddd76505. Red test reproduced repeat-nomination UI bug; adapted V8 domain 17, controller 9, client 13 passed. Native CI for A5 passed; see B1 evidence above.

- [A2 domain and tie proof](verification/2026-12-02-a2.md)
- [A3 local persistence](verification/2026-12-03-a3-local-store.md)
- [A3 host/client integration](verification/2026-12-03-a3-host-client.md)
- [A4 natural ending, writing expiry and native relay harness](verification/2026-12-03-a4-ending-relay.md)
- A4: 17 domain, 8 existing controller, 4 new ending/deadline and 12 component cases passed in adapted V8 (41 total case checks). Four new native real-route relay scenarios authored, not executed yet. Feature branch CI configured; lookup of 96e59e4509e4828757cc868845eb1f371ac70c72 returned no runs yet.
- Integrated client commit f6070eadb8a30dc640c843af85a0f58dee4bfab2; manual replay fix c7c6d2b091ac96b9d3d1487fd02ad6d7a547ce88; client tests e1ef4dece22aa3f6e5dc760ffcb69e7bfa7d69d5; evidence af26be59cf09eb107b6954bcd0e46e352680a2a4.
- Canonical runtime code is bundle/host/playground; packages/playground-contract exports compatibility entrypoints and tests.
- Current run: 17 domain + 8 controller + 10 component checks executed through an in-memory V8 adapter, plus 4 native Node HTTP tests against an injected fake controller. Existing client smoke assertions: 420/420 on main and 420/420 on feature branch via adapted V8 harness. Prior native persistence and crypto evidence is not a rerun after relocation.
- Actual checkout and host/browser unavailable; direct GitHub DNS fails in execution environment. GitHub connector writes/readback work. Do not mistake test tree, static package glob inspection, or simulated users for host installation, npm packing, or production multiplayer.

## Phase gates

| Work | Implemented evidence | Remaining exit gate |
|---|---|---|
| A1 | Host/client/package contract inspected; baseline adapted smoke | Native checkout, baseline scripts, actual cold installation |
| A2 | Domain rules, score boundaries, wallet, tie, local clock and durable store | A4 and A5 native suites passed; continue invariant coverage |
| A3 | Real bundle source tab, local Host endpoint, opt-in simulator, UI and playback callback | Actual host startup/route origin/disposal, A4 full persistent HTTP relay and npm dry-run passed; A5 eligibility implemented, native rerun passed; visual/keyboard/theme/local audio verification and actual install |
| B1 | Initial migration + join/nominate/vote SQL and real DB tests authored | Native 6/6 passed; identity, authorization, reward/settlement, ratings, HTTP and 100 concurrent clients, canonical recording resolution |
| B2 | B2a daily reward + reviewed cancellation SQL native tests passed; B2b frozen tally, verified reveal and winner lock committed (native CI pending) | Normal publication settlement, rating, durable scheduling, outbox, human approval, actual invite-only shared story |
| C1 | Not started | Safe adapters, Story Bible, structured workflows, budget guards |
| C2 | Not started | Ten real chapters, independent human blind review; no synthetic substitute |
| D1 | Not started | Installed plugin and shared service integration, verified native regression |
| D2 | Not started | Real controlled participants, load/security/backup/privacy/rights/budget review |

## TDD acceptance matrix

Partial indicates local evidence only; **no final production acceptance is claimed**.

| TDD ID | State | Outstanding evidence |
|---|---|---|
| T-01 | Partial | 10-seat rule exercised locally and in native PostgreSQL (100 requests, max 24 parallel connections); 100 authenticated HTTP clients absent |
| T-02 | Partial | Local idempotency and manual publish/cancel replay; native API+DB retries |
| T-03 | Partial | Local wallet logic; concurrent transactional boundaries |
| T-04 | Partial | Local settle/refund; B2a atomic DB cancellation native tests passed; normal publication settlement and endpoint outstanding |
| T-05 | Partial | Local daily reward/cap; B2a shared-wallet day/cap claim native tests passed; rating and multi-device integration outstanding |
| T-06 | Partial | Injected simulation clock; DB authoritative time and actual scheduler |
| T-07 | Partial | Local votes/quorum; DB freeze and reviewed tally implemented, native test pending; real identity/risk policy |
| T-08 | Partial | Relocated native proof tests passed on A4; A5 native rerun passed; shared SQL proof and Node cross-check authored, pending native execution and public projection |
| T-09 | Partial | Local cooldown; actual persisted rounds and shared DB |
| T-10 | Partial | Local scoring/pause; real shared workflow |
| T-11 | Partial | Exact local score thresholds and archive; natural completion implemented and adapted cases passed; native full relay passed on A4; shared workflow and actual host outstanding |
| T-12 | Partial | Native post-relocation crash/relay passed on A4; jobs/lease and atomic DB publication |
| T-13 | Pending | Model adapter/budget/safety gates and failure recovery |
| T-14 | Pending | Actual continuous 10 chapters and independent blind review |
| T-15 | Partial | Local custom write-header, origin/type/body validation; real DSH scheme and identity/CSRF/RBAC integration |
| T-16 | Partial | Native Node smoke 420 assertions and package dry-run on A4; actual installed player, lyrics, keyboard, theme and installed A5 verification |
| T-17 | Pending | Actual database/service load and timing evidence |
| T-18 | Partial | Local persistence/recovery and cancellation; production backup/recovery, audits/identity deletion |

Next implementation priority: verify B2b native CI, then implement atomic publication settlement, ratings and scheduling; real DSH installation and browser/keyboard/contrast/audio checks remain blocked without the host. Continue independent Phase B transaction and service implementation/tests where possible, without network deployment or paid services. Local tracks remain local identities, not canonical cross-source recordings; all mock actors and story content remain labelled as simulation. Feature remains disabled by default.
