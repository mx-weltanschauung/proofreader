package database

import (
	"os"
	"strings"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestDocumentAnchorsMigrationDownRefuses(t *testing.T) {
	dsn := os.Getenv("PROOFREADER_TEST_DB_URL")
	if dsn == "" || os.Getenv("PROOFREADER_MIGRATE_TEST") != "1" {
		t.Skip("requires throwaway database")
	}
	ctx := t.Context()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	m, err := migrate.New("file://migrations", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer m.Close()
	if err := m.Migrate(78); err != nil && err != migrate.ErrNoChange {
		t.Fatal(err)
	}
	var id int64
	if err := pool.QueryRow(ctx, `
		INSERT INTO document_anchors (original_revision, checked_revision, kind)
		VALUES (1, 1, 'whole') RETURNING id`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	if err := m.Steps(-1); err == nil || !strings.Contains(err.Error(), "document anchors still exist") {
		t.Fatalf("ожидался отказ отката, получено %v", err)
	}
	if _, err := pool.Exec(ctx, "DELETE FROM document_anchors WHERE id=$1", id); err != nil {
		t.Fatal(err)
	}
	if err := m.Force(78); err != nil {
		t.Fatal(err)
	}
	if err := m.Steps(-1); err != nil {
		t.Fatal(err)
	}
	if err := m.Migrate(78); err != nil {
		t.Fatal(err)
	}
}
