# CLAUDE.md — Project Conventions for new-api

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## MANDATORY: Read AGENTS.md with the Read tool

Do not treat `@AGENTS.md` as loaded. Claude Code does not reliably inline that import.

Before any planning, coding, reviewing, or answering a project question, you MUST call the Read tool on the repo-root file `AGENTS.md` and wait for the full contents. This is the first action of every session and every new task.

Rules:

- Do not start from memory, summaries, or this file alone.
- Do not skip the Read because a previous turn mentioned AGENTS.md.
- Do not replace the Read with a grep, glob, or partial skim.
- After reading, follow every rule in `AGENTS.md` for the rest of the work.
- If the task touches `web/`, also Read `web/AGENTS.md` before editing frontend files.
- If the task touches billing as defined under **Billing rules (mandatory read gate)** in `AGENTS.md`, also Read `.agents/rules/billing.md` in full before planning or editing. Tasks outside that definition may skip it.
- The project skills that `AGENTS.md` and `web/AGENTS.md` refer to (`shadcn-ui`, `i18n-translate`, `vercel-react-best-practices`) are plain files under `.agents/skills/<name>/SKILL.md`, not registered Claude Code skills. When a rule asks for one, Read its `SKILL.md`.

This file only adds commands and an architecture map; AGENTS.md is the source of truth for rules.

## Commands

Backend (three Go modules: root, `relaykit/`, `tokenkit/`; there is no `go.work`):

```bash
make test                                   # all three modules, GOWORK=off (what CI runs)
go test ./service/ -run TestName -count=1   # single test in the root module
cd relaykit && GOWORK=off go test ./...     # module-local; same for tokenkit
go vet ./... && go build ./...              # CI runs both in each module
go run main.go                              # API server on :3000 (default SQLite one-api.db)
```

`main.go` embeds `web/dist` via `//go:embed`, so building/vetting the root `main` package needs that directory. Either build the frontend (`make build-web`) or, when only Go is being checked, create the placeholder CI uses: `mkdir -p web/dist && touch web/dist/index.html`. `make test` skips the root `main` package for this reason.

Database tests run on SQLite by default. Most of them also cover MySQL and PostgreSQL when `TEST_MYSQL_DSN` / `TEST_POSTGRES_DSN` are set, and skip those dialects otherwise; a few suites read their own variables (`TEST_ANALYSIS_*_DSN`, `TEST_FUNDING_*_DSN`, `TEST_CLICKHOUSE_DSN`; grep the test file for `TEST_`). This is how the three-database rule in AGENTS.md is exercised. Use throwaway databases: the tests create and drop tables.

Frontend (run inside `web/`, use Bun; CI uses Bun 1.4.4):

```bash
bun install
bun run dev            # or `make dev-web` from repo root (port 5173)
bun run typecheck      # `bun check -b`, run in CI
bun run test           # vitest, run in CI; single file: bunx vitest run path/to/file.test.ts
bun run lint           # oxlint; `lint:fix` applies fixes
bun run format         # oxfmt via scripts/, preserves protected headers
bun run build          # production build into web/dist; `build:check` typechecks first
bun run i18n:sync
bun run lint:plugins   # oxlint over ../plugins; `format:plugins` / `format:plugins:check` for oxfmt
```

The dev server proxies `/api`, `/v1`, `/mj` and `/pg` to `http://localhost:3000`; set `VITE_REACT_APP_SERVER_URL` to point it elsewhere.

CI (`.github/workflows/ci.yml`) runs on pull requests only: vet, build and `make test` for the backend, typecheck and tests for the frontend. Lint and format are not in CI, so run them locally.

Docker dev stack (API built from local source + Postgres + Redis): `make dev-api`, `make dev-api-rebuild`; `make reset-setup` resets the setup wizard state.

Scheduling end-to-end checks: `e2e/scheduling/` is a Python black-box harness (priority, weight, failover, stickiness, exact quota settlement) that needs a built binary running on a fresh SQLite database plus `mock_upstream.py`; the steps are in `e2e/scheduling/README.md`. It creates a root user and channels, so never point it at a real database. `e2e/doc_parse_test.go` is an ordinary Go test and runs with `make test`.

## Architecture

Request path for relay (`/v1/...`): `router/relay-router.go` → `middleware/` (`TokenAuth`, rate limits, `distributor.go` `Distribute()` picks the first channel) → `controller/relay.go` `Relay()` (retry loop that re-selects through `getChannel`, error rendering per relay format) → `relay/*_handler.go` per API shape → `relay/channel/<provider>/` adaptor (implements `relay/channel/adapter.go`) → upstream. Billing pre-consume/settlement lives in `relay/` + `service/` (see billing gate in AGENTS.md). Async work (video, Midjourney, task plugins) enters through `router/task-router.go` / `video-router.go` and `controller.RelayTask`, and is polled afterwards by system tasks.

Layers: `router/` (route groups) → `controller/` (HTTP handlers) → `service/` (business logic) → `model/` (GORM models, cache, migrations in `model/main.go`). `setting/` holds runtime options loaded from the `options` table; `constant/` holds context keys and channel types. Protocol DTOs and `NewAPIError` live in `relaykit/dto` and `relaykit/types`; the root `dto/` and `types/` keep host-only types (tasks, channel constraints, price data).

Startup and background work: `main.go` `InitResources()` opens the main database and runs migrations, loads authz policy and options, then the log database, Redis and i18n; `main()` then starts sync loops and workers. Nodes share state only through the database and Redis: channel cache, options and authz policy are re-read every `SYNC_FREQUENCY` seconds, and `NODE_TYPE=slave` skips master-only steps. Periodic and long-running jobs are system tasks: a handler implements `service.SystemTaskHandler`, registers through `service.RegisterSystemTaskHandler` (in `controller/system_task_handlers.go` or an `init()` in `service/`), and runs under a database lease (`model/system_task.go`) so that one node owns each run.

Authorization: system roles are in `common/constants.go` (guest 0, user 1, supplier 2, admin 10, root 100). Admin routes add a Casbin permission on top of `AdminAuth` with `handlePermissionRoute(..., authz.ChannelRead / ChannelWrite / ChannelOperate / ChannelSensitiveWrite, ...)` (`router/channel-router.go`, `service/authz/`).

Plugins: single-file JavaScript modules in `plugins/tasks/<key>/plugin.js` are embedded by `plugins/embed.go` and registered in `jsplugin.DefaultRegistry` at init; `pkg/jsplugin/` is the runtime. The directory holds both async task plugins (video and image providers) and request plugins (`param-override`, `request-filter`, ...); provider plugins reach the relay through `relay/channel/providerplugin/`. Their Go tests are `plugins/*_test.go`.

### Local fork: SmartRouter-v2 (智能路由)

This repo is new-api plus local routing, supplier and operations extensions. The upstream side is the second parent of the latest `Merge new-api ...` commit in `git log`, so `git diff --stat <merge>^2 HEAD` lists what the fork changes. Product plans are in `design-plans/`.

**Scheduling center**

- `pkg/scheduler/` — in-process engine (`scheduler.Default`) keeping per "group × channel × model" stats (success rate, first-token latency, in-flight capacity) and computing dynamic weights. Stats are per process, not cluster-wide.
- `service/channel_select.go` (`SelectChannelForRequest`, `CacheGetRandomSatisfiedChannel`) and `service/scheduler_routing.go` / `service/scheduling_config.go` — bridge between new-api channel candidates and the scheduler. `Distribute()`, `Relay()`, `RelayMidjourney()` and task submission all install `service.ObserveSchedulingResponse` (wraps the response writer to time the first output) and defer `EndSchedulingRequest` (releases reservations); each attempt is reported with `StartSchedulingAttempt` / `FinishSchedulingAttempt`. Per "group × model" settings are stored as JSON in the `options` row `SchedulingConfig`.
- Supplier channels are routed in two levels: the platform engine sees one candidate per supplier, and a second engine picks the channel inside that supplier's pool (`service/supplier_routing.go`).
- Admin UI/API: `controller/scheduling.go`, `router/scheduling-router.go`, frontend route `/scheduling`.
- `SCHEDULING.md` documents the metrics, weight formula and operator workflow in detail (Chinese) — read it before changing scheduling behavior, and update it in the same change.

**Suppliers (渠道供应商)**

- Supplier accounts (`RoleSupplierUser`) are management-only identities. `middleware/auth.go` rejects them on every route that is not in the allowlist `supplierDashboardRouteAllowed` (`middleware/supplier_auth.go`), and on access tokens. A new route a supplier must reach has to be added to that allowlist.
- `model/supplier.go`: `SupplierAccount` is what an admin grants a supplier (allowed templates, channel types and models, one `Group`, `MaxChannels`, token caps, pool priority/weight/capacity). `SupplierChannelDraft` is the configuration a supplier submits. Flow: the supplier saves a draft → the validation worker (`controller.StartSupplierValidationWorker`, probes in `controller/supplier_probe.go` and `supplier_realtime_probe.go`) tests it → an admin publishes it with groups, priority and weight (`PublishSupplierChannelDraft`, `SupplierChannelRouting`). When the account names its publishable groups (`AllowedGroups`), a draft saved by the supplier itself carries the groups it chose (`PublishGroups`): the save queues the test and the worker publishes a passed draft without an admin (`PublishTestedSupplierChannelDraft`), keeping the channel's priority and weight. Published channels carry `OwnerSupplierID` and `SupplierPriority`. A supplier can pause or resume its own published channel (`SetSupplierChannelPaused` sets `Channel.SupplierPaused`, which `model.SupplierChannelAvailable` checks at request time; an admin enabling the channel clears it) and set its priority (`SetSupplierChannelPriority`, through `UpdateSupplierChannelRouting` with the published groups and weight). Limits stay admin-only; suppliers read them.
- Supplier keys are encrypted at rest through GORM hooks on `Channel` (`model/supplier_credentials.go`) and are never returned by a management API. Supplier endpoints are treated as untrusted (`service/supplier_transport.go`); connection templates are in `service/supplier_templates.go`.
- Routes (`router/supplier-router.go`): `/api/supplier/*` for the supplier, `/api/suppliers/*` for admins, `/api/channel/read-only/*` for channel viewers (a normal user with `channel_viewer`). Frontend: `web/src/features/suppliers`, routes `/supplier` (supplier workspace) and `/suppliers` (admin), navigation filtering in `web/src/lib/supplier-access.ts`.

**Per-channel limits and accounting**

- RPM / TPM / daily USD budget per channel: `model/channel_limits.go` is a ledger of attempts with leases (reserve → dispatch → sent → settle, release or unknown); `service/channel_limit_relay.go` hooks it into the relay, `service/task_channel_limits.go` and `service/realtime_limits.go` cover async tasks and realtime/WebSocket.
- Channel overview (usage, procurement cost, stability): attempts are written as an outbox in the primary database and projected asynchronously into a daily cube (`model/channel_overview.go`, `StartOverviewProjector`).
- Channel funding (欠费监控): `service/channel_funding.go` classifies upstream balance errors from protocol error fields only; `model/channel_funding.go` keeps incidents and recovery probes.
- Procurement identity and credential versions: `model/upstream_credential.go`. Performance metrics: `pkg/perf_metrics/`, `model/perf_metric_*.go`.

**Error analysis**

- Runs as the `error_analysis` system task. Evidence is captured at relay time (`service/error_analysis_evidence.go`), collected and aggregated per day segment so that later reports reuse finished days (`model/error_analysis_*.go`), then summarized by the analysis model the operator configured (`service/error_analysis*.go`). API `/api/error-analysis` (`controller/error_analysis.go`), UI `web/src/features/error-analysis`.

`.local-tests/` (gitignored) holds ad-hoc local verification artifacts and logs, not part of the test suite.

## README changelog

The READMEs carry a dated changelog instead of a commit-hash marker. When a change is visible to people who use or operate the gateway, add an entry under today's date to `更新日志` in `README.md` and `README.zh_CN.md` (their SmartRouter parts are identical) and to `Changelog` in `README.en.md`, and update the "最近更新" / "Latest update" line near the top of each. Describe what changed for the user, not which files changed; internal refactors and test-only changes get no entry. Keep the upstream README text at the end of each file untouched.

## Open item: MySQL verification of error analysis (run after go-live)

Status: **OPEN**, recorded 2026-11-25 at the owner's request. Delete this section once both steps are done and the result is recorded.

The error analysis changes (`83b4503`, `db4fa2f`, `e5a5891`, `a50e83e` and later error-analysis commits) were verified on real SQLite and PostgreSQL 16.15 only. No MySQL instance was available, so the three-database rule in AGENTS.md is not met yet. Do not describe these changes as verified on MySQL until the steps below have been run.

1. **Run one analysis on the live MySQL deployment.** After the release is deployed, start an error analysis from the console over a real range (for example the last 7 days) and let it finish. Check that the task succeeds, the server log has no SQL error from `error_analysis`, and the request totals in the report match the usage log for the same range.
2. **Run the test suite on MySQL.** The tests drop and recreate their tables, so use a throwaway database, never the production one:

   ```bash
   TEST_ANALYSIS_MYSQL_DSN='user:password@tcp(127.0.0.1:3306)/analysis_test?charset=utf8mb4&parseTime=True&loc=Local' \
     go test -race -count=1 -p 1 -run 'ErrorAnalysis|TestAnalysis' ./service/
   ```

Points that differ on MySQL and deserve a look: request IDs compare case-insensitively under the default collation (the exact request lookup filters again in Go); upserts into `error_analysis_artifacts` use `ON DUPLICATE KEY UPDATE`; the look-ahead for later rows of a request uses `idx_logs_request_id` with up to 1,000 IDs per page; reports are assembled from per-day segments (`model/error_analysis_segments.go`), which count and take the newest ID of each day's log rows and merge artifacts with `task_id IN (...) ORDER BY name`. Run a second analysis the next day as well and check that it reports reused days.

Record the MySQL version, the commands and the results in the handoff, as AGENTS.md requires.
