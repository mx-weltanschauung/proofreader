package database

import (
	"os"
	"strings"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestDocumentDraftCommentsMigration(t *testing.T) {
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
	defer func() { _, _ = m.Close() }()
	migrateTo := func(version uint) {
		t.Helper()
		if err := m.Migrate(version); err != nil {
			t.Fatal(err)
		}
	}

	migrateTo(86)
	if _, err := pool.Exec(ctx, `
		INSERT INTO users (id, nickname, role, password_hash) VALUES (10,'draft-migration','reader','fixture');
		INSERT INTO documents (id, slug, title, markdown_content) VALUES (10,'draft-migration','Draft','Draft text')`); err != nil {
		t.Fatal(err)
	}
	migrateTo(87)
	if _, err := pool.Exec(ctx, `
		INSERT INTO document_draft_comments (document_id, owner_id, author_nickname, body, draft_revision)
		VALUES (10,10,'draft-migration','Keep this comment',0)`); err != nil {
		t.Fatal(err)
	}
	if err := m.Migrate(86); err == nil || !strings.Contains(err.Error(), "table contains comments") {
		t.Fatalf("expected rollback to refuse populated table, got %v", err)
	}
	var body string
	if err := pool.QueryRow(ctx, "SELECT body FROM document_draft_comments").Scan(&body); err != nil || body != "Keep this comment" {
		t.Fatalf("comment after refused rollback: %q, %v", body, err)
	}
	if err := m.Force(87); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, "DELETE FROM document_draft_comments"); err != nil {
		t.Fatal(err)
	}
	migrateTo(86)
	migrateTo(87)
	var count int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM documents WHERE id=10 AND title='Draft'`).Scan(&count); err != nil || count != 1 {
		t.Fatalf("article after round trip: count=%d, %v", count, err)
	}
}
