# B1 checkpoint — 2026-12-03

## Verified A5 baseline

Native GitHub Actions run [46949579412](https://github.com/vicyangworld/dsh-music/actions/runs/46949579412), job 143706815214, was read directly via the GitHub connector. Checked-out source: `83500fc1960a2c31b4ceb002b21cc4b1ddd76505` (not the subsequent documentation-only head). Ubuntu Runner, Node v22.23.5, npm 10.9.9. Native Playground TAP: 28 tests, 28 pass, 0 fail, 0 skipped. Existing player smoke: 420/420 PASS. Package dry-run: required files present, 78 entries. Commands are those in `.github/workflows/playground-offline.yml`. This is CI, not installed DSH host/audio/visual evidence.

Branch compare at start: A5 documentation head a77d009c0d768dad19e2b3e465cc9c819d1f11a8 identical. Open PR search returned ECHO PR #1 only; no changes to it or main.

## B1 implementation, not yet accepted

- 0e5c77d61f52bf8ce0e03602584b4b0bfe03897a: private PostgreSQL schema, immutable ledger and vote audit, unique active round, canonical recording uniqueness, wallet CHECKs, transactional initialization, join, nomination and vote. Server-side trusted calls only; no API exposed.
- e50d2cbd7b16a0084a1d9af71359cd2fa446a7e0: native psql integration harness; 100 independent account requests with at most 24 concurrent SQL connections; verify exactly 10 seats, no rejected-user debit, replay and vote replacement.
- 7f3d857b4b215ec70da377587d0e613d03e2492d: disposable PostgreSQL 16 service in standard public repository CI. Run 46957884184 observed in progress; no pass/fail asserted.
- 66357ea86475461a6561395a300f178fcff79ee3: additional negative cases for expired time, suspended user, cross-round ballot and atomic rollback on injected outbox failure. No CI result yet.

Reproduction on a disposable loopback PostgreSQL 16 database named playground_test only:
```sh
psql -X -v ON_ERROR_STOP=1 -f services/playground-db/migrations/001_core.sql
PLAYGROUND_DB_TEST=1 node --test services/playground-db/core.test.mjs
```
Set PGHOST=127.0.0.1, PGDATABASE=playground_test and appropriate local fixture credentials. No production database or application is deployed. Local execution environment: Node v22.16.0 available, psql/postgres/docker absent, git ls-remote failed DNS resolution. Therefore migration and new DB tests have **not** been executed locally. Native CI evidence is required; 100 burst attempts at 24 concurrency do not satisfy full 100 concurrent authorized HTTP clients.

Remaining B1: real CI logs and fixes; invite/OIDC authentication and RBAC, HTTP schema/permission/rate-limit tests, canonical resolver with aliases, daily rewards/settle/release, ratings, tally, scheduler, public read models, DB roles separated from migration owner and production privacy/recovery. Fixture-only direct SQL is not public identity or anti-cheat evidence. No change to default offline plugin, no paid service, no personal data.
