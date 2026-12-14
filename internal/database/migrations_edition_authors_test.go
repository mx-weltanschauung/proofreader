package database

import (
	"context"
	"os"
	"strings"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestEditionAuthorsMigration(t *testing.T) {
	dsn := os.Getenv("PROOFREADER_TEST_DB_URL")
	if dsn == "" || os.Getenv("PROOFREADER_MIGRATE_TEST") != "1" {
		t.Skip("requires a throwaway migration DB")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	m, err := migrate.New("file://migrations", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _, _ = m.Close() }()
	at := func(version uint) {
		t.Helper()
		if err := m.Migrate(version); err != nil {
			t.Fatal(err)
		}
	}
	exec := func(sql string) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	count := func(want int) {
		t.Helper()
		var got int
		if err := pool.QueryRow(ctx, "SELECT count(*) FROM edition_authors").Scan(&got); err != nil || got != want {
			t.Fatalf("authors=%d, want %d: %v", got, want, err)
		}
	}
	at(71)
	exec("INSERT INTO editions (id,title,slug) VALUES (10,'Сочинения И. Белова','fixture'); INSERT INTO persons (id,name,slug,sort_key) VALUES (20,'И. Белов','fixture','белов')")
	at(72)
	count(0)
	at(71)
	at(72)
	exec("INSERT INTO edition_authors VALUES (10,20,1)")
	if err := m.Steps(-1); err == nil || !strings.Contains(err.Error(), "edition authors") {
		t.Fatalf("down: %v", err)
	}
	if v, dirty, err := m.Version(); err != nil || v != 71 || !dirty {
		t.Fatalf("version=%d dirty=%v: %v", v, dirty, err)
	}
	count(1)
	exec("DELETE FROM editions WHERE id=10")
	count(0)
}
