# Playground V1.0 — implementation and acceptance tracker

Updated 2026-12-03. Scope: Playground_PRD_v1.0.md and Playground_TDD_v1.0.md. This is an execution ledger, not a release approval. No paid service, production identity, uploads of local music data, main merge or npm publication is authorized.

## Evidence and checkpoint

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
| A2 | Domain rules, score boundaries, wallet, tie, local clock and durable store | Run unified native suite after module relocation; recheck invariants |
| A3 | Real bundle source tab, local Host endpoint, opt-in simulator, UI and playback callback | Actual host startup/route origin/disposal, full persistent HTTP relay, npm packing, visual/keyboard/theme/local audio verification; eligibility UX, native writing timeout and natural-ending rerun |
| B1 | Not started | Real PostgreSQL migrations, transactions, invitation identity, authorization, concurrency, canonical recording resolution |
| B2 | Not started | Durable scheduling, outbox, human approval, actual invite-only shared story |
| C1 | Not started | Safe adapters, Story Bible, structured workflows, budget guards |
| C2 | Not started | Ten real chapters, independent human blind review; no synthetic substitute |
| D1 | Not started | Installed plugin and shared service integration, verified native regression |
| D2 | Not started | Real controlled participants, load/security/backup/privacy/rights/budget review |

## TDD acceptance matrix

Partial indicates local evidence only; **no final production acceptance is claimed**.

| TDD ID | State | Outstanding evidence |
|---|---|---|
| T-01 | Partial | 10-seat rule exercised locally; 100 concurrent authorized DB clients absent |
| T-02 | Partial | Local idempotency and manual publish/cancel replay; native API+DB retries |
| T-03 | Partial | Local wallet logic; concurrent transactional boundaries |
| T-04 | Partial | Local settle/refund; durable endpoint and DB transaction |
| T-05 | Partial | Local daily reward/cap; multi-device shared DB |
| T-06 | Partial | Injected simulation clock; DB authoritative time and actual scheduler |
| T-07 | Partial | Local votes/quorum; real identity/qualification and DB locking |
| T-08 | Partial | Prior cryptographic proof tests; relocated native rerun and shared proof audit |
| T-09 | Partial | Local cooldown; actual persisted rounds and shared DB |
| T-10 | Partial | Local scoring/pause; real shared workflow |
| T-11 | Partial | Exact local score thresholds and archive; natural completion implemented and adapted cases passed; actual native full relay |
| T-12 | Partial | Prior native crash evidence and local replay fix; post-relocation rerun, jobs/lease and atomic DB publication |
| T-13 | Pending | Model adapter/budget/safety gates and failure recovery |
| T-14 | Pending | Actual continuous 10 chapters and independent blind review |
| T-15 | Partial | Local custom write-header, origin/type/body validation; real DSH scheme and identity/CSRF/RBAC integration |
| T-16 | Partial | One injected player and adapted 420 assertions; actual installed player, lyrics, keyboard, theme and package checks |
| T-17 | Pending | Actual database/service load and timing evidence |
| T-18 | Partial | Local persistence/recovery and cancellation; production backup/recovery, audits/identity deletion |

Next implementation priority: execute the committed native full persistent HTTP relay harness and relocated native module tests, retrieve CI run and logs if available, then verify existing native regression and packaging/install with actual environment. Improve nomination eligibility and localized error feedback. Where DSH access is absent, keep implementing independently testable gaps without claiming host acceptance. Local tracks are resolved by local library identity, not cross-source canonical recording verification; all mock actors and story content remain labelled as simulation. Keep feature disabled by default and prohibit network/model side effects.
