package database

import (
	"context"
	"errors"
	"os"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestHelpMigrationPreservesCorpusAndAccounts(t *testing.T) {
	dsn := os.Getenv("PROOFREADER_TEST_DB_URL")
	if dsn == "" || os.Getenv("PROOFREADER_MIGRATE_TEST") != "1" {
		t.Skip("requires a throwaway DB")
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

	apply := func(version uint) {
		t.Helper()
		if err := m.Migrate(version); err != nil && !errors.Is(err, migrate.ErrNoChange) {
			t.Fatal(err)
		}
		if current, dirty, err := m.Version(); err != nil || dirty || current != version {
			t.Fatalf("migration version=%d, dirty=%v: %v", current, dirty, err)
		}
	}
	apply(58)
	var owner, work, page int64
	if err := pool.QueryRow(ctx, `INSERT INTO users (role, nickname, password_hash)
		VALUES ('reader', 'help-migration', 'x') RETURNING id`).Scan(&owner); err != nil {
		t.Fatal(err)
	}
	defer func() { _, _ = pool.Exec(ctx, "DELETE FROM users WHERE id=$1", owner) }()
	if err := pool.QueryRow(ctx, `INSERT INTO works (title, file_path, owner_id)
		VALUES ('Том до миграции', 'fixture.pdf', $1) RETURNING id`, owner).Scan(&work); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `INSERT INTO pages (work_id, page_number, content_markdown)
		VALUES ($1, 1, 'Текст до миграции') RETURNING id`, work).Scan(&page); err != nil {
		t.Fatal(err)
	}
	checkCorpus := func() {
		t.Helper()
		var nick, markdown string
		err := pool.QueryRow(ctx, `SELECT u.nickname, p.content_markdown FROM pages p
			JOIN works w ON w.id=p.work_id JOIN users u ON u.id=w.owner_id
			WHERE p.id=$1`, page).Scan(&nick, &markdown)
		if err != nil || nick != "help-migration" || markdown != "Текст до миграции" {
			t.Fatalf("old rows changed: %q, %q, %v", nick, markdown, err)
		}
	}

	apply(59)
	checkCorpus()
	var request int64
	if err := pool.QueryRow(ctx, `INSERT INTO help_requests (author_id, publication_key, kind, title, description, work_id)
		VALUES ($1, '00000000-0000-4000-8000-000000000057', 'source', 'Просьба', 'Описание', $2)
		RETURNING id`, owner, work).Scan(&request); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO help_parts (request_id) VALUES ($1)`, request); err != nil {
		t.Fatal(err)
	}
	apply(58)
	checkCorpus()
	var dropped bool
	if err := pool.QueryRow(ctx, `SELECT to_regclass('help_requests') IS NULL`).Scan(&dropped); err != nil || !dropped {
		t.Fatalf("rollback left the help table: %v", err)
	}
	apply(59)
	checkCorpus()
}
