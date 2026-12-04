package dbtest

import (
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"
)

// These tests need no database: they check what a test is told when the database of its binary could not be prepared.

// recorder is a testing.TB that keeps the message of Fatalf instead of ending the test.
type recorder struct {
	testing.TB
	fatal string
}

func (r *recorder) Helper() {}

func (r *recorder) Fatalf(format string, args ...any) { r.fatal = fmt.Sprintf(format, args...) }

// keepState puts the state of the package back after a test that changed it.
func keepState(t *testing.T) {
	err, p, took := setupErr, pool, setupTook
	t.Cleanup(func() { setupErr, pool, setupTook = err, p, took })
}

func TestASetupThatPanicsLeavesItsErrorForEveryTest(t *testing.T) {
	keepState(t)
	setupErr, pool = nil, nil
	prepare(func() { panic("container start: No such container: cc6fc42f") })
	if setupErr == nil || !strings.Contains(setupErr.Error(), "panicked") || !strings.Contains(setupErr.Error(), "No such container: cc6fc42f") {
		t.Fatalf("the panic is the error of the setup: %v", setupErr)
	}
}

func TestASetupThatEndsWithoutADatabaseIsAnError(t *testing.T) {
	keepState(t)
	setupErr, pool = nil, nil
	prepare(func() {})
	if setupErr == nil || !strings.Contains(setupErr.Error(), "without a database") {
		t.Fatalf("no pool and no error: %v", setupErr)
	}
}

func TestAFailedSetupIsKeptAsItWas(t *testing.T) {
	keepState(t)
	setupErr, pool = nil, nil
	cause := errors.New("dbtest: migrate: 00065_business_day.sql: lock timeout")
	prepare(func() { setupErr = cause })
	if !errors.Is(setupErr, cause) {
		t.Fatalf("the error of the setup is kept: %v", setupErr)
	}
}

// Every test after the first gets the error of the setup itself, said to be the one of the whole binary, not a bare failure.
func TestEveryTestIsToldTheErrorOfTheSetup(t *testing.T) {
	var r recorder
	setupFailed(&r, errors.New("dbtest: start postgres container: No such container: cc6fc42f"), 5480*time.Millisecond)
	for _, want := range []string{"No such container: cc6fc42f", "every database test of the package", "5.48s"} {
		if !strings.Contains(r.fatal, want) {
			t.Errorf("the message %q does not say %q", r.fatal, want)
		}
	}
}
