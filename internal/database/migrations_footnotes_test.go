package database

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	migratedb "github.com/golang-migrate/migrate/v4/database"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestDropLegacyFootnotesMigration(t *testing.T) {
	dsn := os.Getenv("PROOFREADER_TEST_DB_URL")
	if dsn == "" || os.Getenv("PROOFREADER_MIGRATE_TEST") != "1" {
		t.Skip("requires a throwaway migration DB")
	}

	const previous, removal = 73, 74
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

	if err := m.Migrate(previous); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		t.Fatal(err)
	}
	if err := m.Steps(1); err != nil {
		t.Fatal(err)
	}
	var removed bool
	err = pool.QueryRow(ctx, `SELECT to_regclass('footnotes') IS NULL
		AND to_regclass('footnotes_id_seq') IS NULL
		AND to_regclass('idx_footnotes_page') IS NULL
		AND to_regclass('idx_footnotes_order') IS NULL
		AND to_regclass('note_scan_sources') IS NOT NULL
		AND to_regprocedure('update_updated_at_column()') IS NOT NULL`).Scan(&removed)
	if err != nil || !removed {
		t.Fatalf("неверная схема после удаления footnotes: %v", err)
	}
	if err := m.Steps(-1); err != nil {
		t.Fatal(err)
	}

	const body = "Историческая запись"
	var noteID int64
	err = pool.QueryRow(ctx, `
		WITH u AS (
			INSERT INTO users (email, password_hash, role)
			VALUES ('migration-footnotes@example.invalid', 'x', 'administrator')
			RETURNING id
		), w AS (
			INSERT INTO works (title, file_path, owner_id)
			SELECT 'Миграция сносок', '', id FROM u RETURNING id
		), p AS (
			INSERT INTO pages (work_id, page_number)
			SELECT id, 1 FROM w RETURNING id
		)
		INSERT INTO footnotes (page_id, content_markdown, order_number)
		SELECT id, $1, 1 FROM p RETURNING id`, body).Scan(&noteID)
	if err != nil {
		t.Fatal(err)
	}

	var migrationErr migratedb.Error
	err = m.Steps(1)
	if !errors.As(err, &migrationErr) || !strings.Contains(migrationErr.Err, "в таблице footnotes есть записи") {
		t.Fatalf("ожидался отказ из-за записей в footnotes, получено: %v", err)
	}
	version, dirty, err := m.Version()
	if err != nil || version != removal || !dirty {
		t.Fatalf("после отказа version=%d, dirty=%t, err=%v", version, dirty, err)
	}
	var preserved string
	if err := pool.QueryRow(ctx, `SELECT content_markdown FROM footnotes WHERE id = $1`, noteID).Scan(&preserved); err != nil || preserved != body {
		t.Fatalf("запись не сохранилась после отказа: %q, %v", preserved, err)
	}

	if err := m.Force(previous); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM footnotes WHERE id = $1`, noteID); err != nil {
		t.Fatal(err)
	}
	if err := m.Steps(1); err != nil {
		t.Fatal(err)
	}
}
