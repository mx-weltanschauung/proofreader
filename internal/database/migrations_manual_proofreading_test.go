package database

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestManualProofreadingMigration(t *testing.T) {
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

	if err := m.Migrate(57); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		t.Fatal(err)
	}
	var user, work, page int64
	if err := pool.QueryRow(ctx, `INSERT INTO users (email, password_hash, role)
		VALUES ('manual-migration@example.test','x','administrator') RETURNING id`).Scan(&user); err != nil {
		t.Fatal(err)
	}
	defer func() { _, _ = pool.Exec(ctx, `DELETE FROM users WHERE id=$1`, user) }()
	if err := pool.QueryRow(ctx, `INSERT INTO works (title, file_path, owner_id, publication_year, publisher)
		VALUES ('Старый том','',$1,1918,'Старое издательство') RETURNING id`, user).Scan(&work); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `INSERT INTO pages(work_id,page_number,content_markdown)
		VALUES ($1,1,'Текст до миграции') RETURNING id`, work).Scan(&page); err != nil {
		t.Fatal(err)
	}
	checkPage := func() {
		t.Helper()
		var text, publisher string
		var year int
		err := pool.QueryRow(ctx, `SELECT p.content_markdown, w.publication_year, w.publisher
			FROM pages p JOIN works w ON w.id = p.work_id WHERE p.id = $1`, page).Scan(&text, &year, &publisher)
		if err != nil || text != "Текст до миграции" || year != 1918 || publisher != "Старое издательство" {
			t.Fatalf("existing text or catalogue changed: text=%q, year=%d, publisher=%q, err=%v",
				text, year, publisher, err)
		}
	}
	if err := m.Migrate(58); err != nil {
		t.Fatal(err)
	}
	checkPage()
	if err := m.Steps(-1); err != nil {
		t.Fatal(err)
	}
	checkPage()
	if err := m.Migrate(58); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO manual_proofreading_tasks (page_id, user_id, state)
		VALUES ($1,$2,'clean')`, page, user); err != nil {
		t.Fatal(err)
	}
	err = m.Steps(-1)
	if err == nil || !strings.Contains(err.Error(), "шаг вниз 000058") {
		t.Fatalf("down did not protect the check: %v", err)
	}
	checkPage()
	var count int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM manual_proofreading_tasks WHERE page_id=$1`, page).Scan(&count); err != nil || count != 1 {
		t.Fatalf("saved check was lost: count=%d, err=%v", count, err)
	}
	if err := m.Force(58); err != nil {
		t.Fatal(err)
	}
}
