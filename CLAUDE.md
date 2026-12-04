# KamaraPMS: instructions for Claude Code

Multi-tenant hotel PMS: Go modular monolith + PostgreSQL + Vue 3/TypeScript. An independent, from-scratch
project: do not borrow conventions from other PMS products.

## Where things are decided

- `docs/architecture/`: the approved design. **Read it before changing behaviour.** Start with `README.md`
  (status). Key files: `02-database-schema.md`, `03-financial-engines.md`, `04-operations.md`,
  `05-transactions-locking.md`, `06-api.md`, `07-milestones.md`.
- Status: **M0, M1, M2, M3, M4, M5, M6, M7, M8, M9, M10, M11, M12, M13, M14, M15 done: the MVP in 07-milestones.md is complete.** Since then: PDF documents and confirmation e-mail, corporate accounts, groups and the city ledger, the POS, and the Inventory module (masters, ledger, purchasing, movements, recipes, snapshots and reports: finished with PR 5, `docs/architecture/35-inventory.md`); see `docs/architecture/README.md`.
  New work starts from a request, not from the milestone list; keep the same rules (DB, backend, API, frontend and
  tests together; see 07-milestones.md for how each area was built).
- Rejected decisions must not come back: `rooms.status`, `taxes.is_inclusive`, `payments.currency_code`,
  `properties.business_date`, microservices, reservation-header dates/room statuses.

## Setup

- **Cloud sandbox (Claude Code on the web):** the SessionStart hook runs `scripts/cloud-setup.sh`
  (PostgreSQL on 127.0.0.1:5432 pms/pms, `.env`, migrations). If `PMS_TEST_DATABASE_URL` is not in `.env`
  or the environment, run `scripts/cloud-setup.sh` yourself first. There is no Docker there.
- **Local (Windows, owner's machine):** Docker Desktop. Dev DB: `docker compose up -d db` (port 55432);
  API on 127.0.0.1:18080 (8080 is taken by a Windows service); `.env` is read automatically by `cmd/*`.

## Commands

```bash
go build ./... && go vet ./...
go test ./...                     # DB tests: testcontainers (Docker) or PMS_TEST_DATABASE_URL (own temp DB per package)
scripts/db-test.sh                # migrations up/down/up + 80 schema integrity tests
scripts/dbtest-clean.sh           # lists the pms_test_<12 hex> databases a killed `go test` left on the PMS_TEST_DATABASE_URL server; --yes drops the unused ones
scripts/lint.sh                   # golangci-lint v2.14.0 (must report 0 issues)
scripts/sqlc.sh generate          # after editing any queries.sql; CI fails if generated code is stale
go run ./cmd/migrate up|down|status
go run ./cmd/pms-admin create-tenant|create-admin ...   # also plans, subscriptions and invoices: run it without arguments (docs/architecture/26-subscriptions.md)
go run ./cmd/pms-seed rooms -tenant DEMO -property BALI   # demo data for a DEVELOPMENT database: 100 rooms over 4 types (idempotent, -dry-run shows it)
go run ./cmd/pms-seed rates -tenant DEMO -property BALI   # demo rate plan RO and 90 days of prices per room type, higher on Fri/Sat (idempotent)
go run ./cmd/pms-seed inventory -tenant DEMO -property BALI   # demo inventory (units, items, warehouses, opening stock, purchasing, movements, recipes); it leaves a count of the bar OPEN, which holds the night audit until it is approved or cancelled (Inventory → Counts); -no-open-count leaves it out (idempotent, -dry-run shows it)
go run ./cmd/pms-seed nightaudit -tenant DEMO -property BALI   # demo recipients of the night audit pack: five addresses on the reserved domain .example, one inactive (idempotent, -dry-run shows it)
go run ./cmd/pms-seed assets -tenant DEMO -property BALI   # demo fixed asset register: four locations, the opening balances of 13 old assets with journal and departments (one asset left without), and five waiting-list lines from a bill, the cashier, the bank and a manual journal, a write-off of 50 pieces of a batch, a sale that waits for an approver, an open stock-take and a repair request that names an asset (it sets the approval rule of ASSET_DISPOSAL to DISTINCT and makes a clerk user without a known password to ask for it) (idempotent, -dry-run shows it)
PMS_SEED_PASSWORD=... go run ./cmd/pms-seed inventory-days -tenant DEMO -property BALI   # ten business days of POS sales, waste, staff meals... closed by the night audit through the running API (-dry-run shows the plan)
cd web && npm test && npm run type-check && npm run build
scripts/e2e.sh [spec...]          # Playwright E2E on the database pms_e2e (reset each run): web/e2e/, cases in docs/qa/e2e-test-cases.md; E2E_SKIP_NIGHT_AUDIT=1 keeps the day open
docker compose -f deploy/compose.yaml up -d --build   # the production-like stack (docs/deployment.md); then scripts/prod-smoke.sh. Its project name is kamarapms-deploy: never rename it to kamarapms (that is the dev database)
scripts/db-backup.sh | db-restore.sh | restore-drill.sh   # backup, restore into an EMPTY database, full rehearsal (docs/backup-restore.md). Restore targets are new containers (kamarapms-backup-test), never the dev database
docker compose -f deploy/compose.yaml run --rm backup now   # the backup before an upgrade (scheduler, alert, encrypted secondary copy: the `backup` service, docs/backup-restore.md sections 14-16)
cd web && npm run gen:api         # after editing api/openapi.yaml (the TS types are generated, never hand-edited)
```

Before saying a milestone or change is done, run: build, vet, lint, `go test ./...`, `scripts/db-test.sh`
(if migrations changed), `scripts/sqlc.sh diff`, and the web checks.

## Non-negotiable conventions

- **Business date ≠ server date.** Hotel dates come only from the OPEN `business_days` row
  (`tenancy.Service.CurrentBusinessDay` / `RequireOpenBusinessDay`). `time.Now` is lint-forbidden outside
  `internal/platform/clock`; use the injected `clock.Clock` for instants.
- **Dates are `civil.Date`, times of day `civil.TimeOfDay`**, never `time.Time`. Instants are UTC.
- **Money is `decimal.Decimal`** (never float; `decimal.NewFromFloat` is lint-forbidden), a string in JSON,
  `numeric(18,3)` in SQL, rounded half away from zero at `properties.currency_decimals` (0 to 3).
- **Transactions:** a use case opens `TxManager.WithinTx`; services join the ambient transaction and never
  commit. Row locks only via `db.LockRows` / `db.EnterLockLevel` (global lock order is enforced at runtime:
  subscription (quota) → business day → room types → rooms → reservations → stays → folios → payments/cashier shifts → companies → groups → accounting → suppliers → bank accounts → tax profiles/budgets → sequences).
- **Every business-dated write** first calls `RequireOpenBusinessDay(ctx, propertyID, db.ForShare, …)`. That is the application gate; behind it a database trigger (`business_day_must_be_open`, migration 00065) refuses a ledger or cash row (folio items, payments, room-night postings, city ledger receipts, adjustments and invoices, shift movements and shifts) dated a CLOSED day (`BUSINESS_DAY_CLOSED`). A new table that holds posting rows dated by the business day needs the same trigger; journals, supplier and tax documents and operational records are not covered.
- **Errors:** return `*apperr.Error` with a stable code. DB constraint names map to codes in
  `internal/platform/db/errors.go` (a test verifies every name exists). New constraint → add a mapping.
- **Tenancy isolation:** every query is scoped by `tenant_id`/`property_id`; composite FKs make cross-tenant
  references impossible. Another tenant's or unassigned property → 404 `PROPERTY_NOT_FOUND`, missing
  permission → 403 `PERMISSION_DENIED` (`auth.Authorizer`).
- **Audit:** every state change writes `audit.Writer.Write` in the same transaction.
- **Ledger:** folio items are append-only; corrections are reversals/adjustments. A transaction group (`folio_item_groups`) is presentation only: no money query may read it, and moving a line between groups writes no reversal, posting or journal (`docs/architecture/20-transaction-group.md`). Only
  `ChargeCalculationEngine` computes tax/service; only `FolioPostingService` writes `folio_items`;
  only `RoomChargePostingService` posts room charges (design: 03-financial-engines.md).
- **Migrations:** never edit an applied migration; add a new numbered file (goose format, with Down).
- **Tests use real PostgreSQL** (`dbtest.Pool` + `dbtest.Reset`, `TestMain` → `dbtest.RunMain`). Constraint
  and locking behaviour must be tested, including races where relevant.
- **Module layout:** `internal/<module>/` with `model.go` (pure rules), `service.go` (use cases),
  `store.go` + `queries.sql` (+ generated `<module>db/`), `http.go` (thin handlers). Wire in `internal/app`.
- **Frontend:** access token in memory only (`api/session.ts`); refresh token is an httpOnly cookie.
  Mock the API client with a fresh `vi.fn()` per test (Vitest 5 quirk with mockReset/mockClear).
  TypeScript stays on 5.x (TS 7 lacks the JS API vue-tsc/openapi-typescript need).
  The UI is built on Tailwind v4 + `components/ui` (see `docs/architecture/README.md`): it styles with utilities (`assets/tailwind.css` is the only stylesheet, no preflight), and texts go through `src/i18n` keys (English and Indonesian). A redesign changes templates and styles only; keep `data-testid`, input `name` and heading text that tests read.
- **Line endings LF** (`.gitattributes`); gofmt rejects CRLF.
- Never commit `.env`, `bin/`, or secrets.
