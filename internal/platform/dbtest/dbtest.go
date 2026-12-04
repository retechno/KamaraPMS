// Package dbtest provides a real, migrated PostgreSQL database for integration
// tests. Constraint and locking behaviour cannot be mocked, so every test that
// touches SQL runs against PostgreSQL.
//
// Two modes:
//
//   - Default: a disposable container (testcontainers, needs Docker) is started
//     once per test binary.
//   - PMS_TEST_DATABASE_URL set, in the environment or in the repository's .env (no Docker needed, e.g. CI services or cloud
//     sandboxes): every test binary creates its OWN temporary database on that
//     server and drops it afterwards. `go test ./...` runs packages in parallel,
//     so sharing one database would let one package truncate another's data.
//     The URL's role needs the CREATEDB privilege.
//     A binary that is killed never drops its database: scripts/dbtest-clean.sh lists those (and drops them with --yes).
//
// Tests are skipped with -short.
//
// Usage:
//
//	func TestMain(m *testing.M) { os.Exit(dbtest.RunMain(m)) }
//
//	func TestSomething(t *testing.T) {
//	    pool := dbtest.Pool(t)
//	    dbtest.Reset(t, pool)
//	    ...
//	}
package dbtest

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"runtime/debug"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/testcontainers/testcontainers-go"
	tcpostgres "github.com/testcontainers/testcontainers-go/modules/postgres"

	"kamarapms/internal/platform/clock"
	"kamarapms/internal/platform/config"
	"kamarapms/internal/platform/db"
	"kamarapms/internal/platform/migrate"
)

// Image is the PostgreSQL image used for tests (the minimum supported version).
const Image = "postgres:16-alpine"

var (
	once      sync.Once
	pool      *pgxpool.Pool
	container testcontainers.Container
	dropDB    func() // removes the temporary database in external-server mode
	setupErr  error
	setupTook time.Duration // how long the setup ran, said with its error
)

func setup() {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()

	// Sandboxes (scripts/cloud-setup.sh) record the test server in the repository's .env.
	if root, ok := repoRoot(); ok {
		if err := config.LoadDotEnv(filepath.Join(root, ".env")); err != nil {
			setupErr = err
			return
		}
	}

	var url string
	if server := os.Getenv("PMS_TEST_DATABASE_URL"); server != "" {
		url, dropDB, setupErr = temporaryDatabase(ctx, server)
		if setupErr != nil {
			return
		}
	} else {
		c, err := tcpostgres.Run(ctx, Image,
			tcpostgres.WithDatabase("pms"),
			tcpostgres.WithUsername("pms"),
			tcpostgres.WithPassword("pms"),
			tcpostgres.BasicWaitStrategies(),
		)
		if err != nil {
			setupErr = fmt.Errorf("dbtest: start postgres container (is Docker running? or set PMS_TEST_DATABASE_URL): %w", err)
			return
		}
		container = c
		if url, err = c.ConnectionString(ctx, "sslmode=disable"); err != nil {
			setupErr = fmt.Errorf("dbtest: connection string: %w", err)
			return
		}
	}

	p, err := db.Open(ctx, url, 10)
	if err != nil {
		setupErr = err
		return
	}
	if _, err := migrate.Up(ctx, p); err != nil {
		p.Close()
		setupErr = fmt.Errorf("dbtest: migrate: %w", err)
		return
	}
	pool = p
}

// temporaryDatabase creates a uniquely named database on the server behind
// serverURL and returns its URL and a function that drops it.
func temporaryDatabase(ctx context.Context, serverURL string) (string, func(), error) {
	admin, err := pgx.Connect(ctx, serverURL)
	if err != nil {
		return "", nil, fmt.Errorf("dbtest: connect to PMS_TEST_DATABASE_URL: %w", err)
	}
	defer func() { _ = admin.Close(ctx) }()

	suffix := make([]byte, 6)
	if _, err := rand.Read(suffix); err != nil {
		return "", nil, err
	}
	name := "pms_test_" + hex.EncodeToString(suffix)
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+pgx.Identifier{name}.Sanitize()); err != nil {
		return "", nil, fmt.Errorf("dbtest: create temporary database (the role needs CREATEDB): %w", err)
	}

	u, err := url.Parse(serverURL)
	if err != nil {
		return "", nil, fmt.Errorf("dbtest: PMS_TEST_DATABASE_URL must be a postgres:// URL: %w", err)
	}
	u.Path = "/" + name

	drop := func() {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		conn, err := pgx.Connect(ctx, serverURL)
		if err != nil {
			return
		}
		defer func() { _ = conn.Close(ctx) }()
		_, _ = conn.Exec(ctx, "DROP DATABASE IF EXISTS "+pgx.Identifier{name}.Sanitize()+" WITH (FORCE)")
	}
	return u.String(), drop, nil
}

// repoRoot finds the module root (the directory holding go.mod) above the
// test's working directory, which is the package directory.
func repoRoot() (string, bool) {
	dir, err := os.Getwd()
	if err != nil {
		return "", false
	}
	for {
		if _, err := os.Stat(filepath.Join(dir, "go.mod")); err == nil {
			return dir, true
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return "", false
		}
		dir = parent
	}
}

// Pool returns the shared, migrated pool, starting the database on first use.
func Pool(t testing.TB) *pgxpool.Pool {
	t.Helper()
	if testing.Short() {
		t.Skip("database test skipped in -short mode")
	}
	once.Do(func() { prepare(setup) })
	if setupErr != nil {
		setupFailed(t, setupErr, setupTook)
	}
	return pool
}

// prepare runs the setup once for the binary and keeps what went wrong: its error, a panic (sync.Once marks a panicking setup as done, so without
// this every test after the first would find no pool and fail in no time without the cause), or an end without a database.
func prepare(run func()) {
	start := clock.System{}.Now()
	defer func() {
		if r := recover(); r != nil {
			setupErr = fmt.Errorf("dbtest: setup panicked: %v\n%s", r, debug.Stack())
		}
		if setupErr == nil && pool == nil {
			setupErr = errors.New("dbtest: setup ended without a database and without an error")
		}
		setupTook = clock.System{}.Now().Sub(start)
	}()
	run()
}

// setupFailed ends a test whose database could not be prepared with the error of the setup itself. The setup runs once, at the first test of the
// binary: every later test fails at once, and says why.
func setupFailed(t testing.TB, err error, took time.Duration) {
	t.Helper()
	t.Fatalf("dbtest: the database of this test binary could not be prepared, so every database test of the package fails with this same error (the setup ran once, at its first test, for %s):\n%v",
		took.Round(10*time.Millisecond), err)
}

// Reset empties every application table (keeping the migration history) so a
// test starts from a clean database. Tests using Reset must not run in parallel.
func Reset(t testing.TB, p *pgxpool.Pool) {
	t.Helper()
	_, err := p.Exec(context.Background(), `
DO $$
DECLARE tables text;
BEGIN
    PERFORM set_config('pms.allow_truncate', 'on', true); -- the ledger tables refuse TRUNCATE otherwise
    SELECT string_agg(format('%I', tablename), ', ') INTO tables
      FROM pg_tables
     WHERE schemaname = 'public' AND tablename <> 'goose_db_version';
    IF tables IS NOT NULL THEN
        EXECUTE 'TRUNCATE ' || tables || ' RESTART IDENTITY CASCADE';
    END IF;
    IF to_regproc('seed_subscription_plans') IS NOT NULL THEN
        PERFORM seed_subscription_plans(); -- reference data the migration seeds: a new tenant needs the default plan
    END IF;
END $$`)
	if err != nil {
		t.Fatalf("dbtest: reset: %v", err)
	}
	t.Cleanup(func() { checkClosedFoliosAreZero(t, p) })
}

// checkClosedFoliosAreZero ends every test that used Reset: a folio can only be closed with a zero balance, and nothing is posted to a closed one, so no closed folio may have a balance.
// The list of folios relies on it (it does not read the items of a closed folio), and this is what holds it true after every way a test closed a folio: CloseFolio, the check-out, the
// reverse of a check-in, the transfer of a balance to the city ledger.
func checkClosedFoliosAreZero(t testing.TB, p *pgxpool.Pool) {
	var n int
	var numbers *string
	err := p.QueryRow(context.Background(), `
		SELECT count(*), string_agg(fo.folio_number, ', ') FROM folios fo
		WHERE fo.status = 'CLOSED' AND COALESCE((SELECT sum(i.debit) - sum(i.credit) FROM folio_items i WHERE i.property_id = fo.property_id AND i.folio_id = fo.id), 0) <> 0`).Scan(&n, &numbers)
	if err != nil {
		return // the schema is not the application's (a test of the migrations themselves)
	}
	if n != 0 {
		t.Errorf("dbtest: %d closed folio(s) have a balance that is not zero: %s", n, *numbers)
	}
}

// RunMain runs the package's tests and then removes the test database.
func RunMain(m *testing.M) int {
	code := m.Run()
	if pool != nil {
		pool.Close()
	}
	if dropDB != nil {
		dropDB()
	}
	if container != nil {
		_ = testcontainers.TerminateContainer(container)
	}
	return code
}
