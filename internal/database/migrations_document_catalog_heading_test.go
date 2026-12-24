package database

import (
	"errors"
	"os"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestDocumentCatalogHeadingMigration(t *testing.T) {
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
	migrateTo := func(version uint) {
		t.Helper()
		if err := m.Migrate(version); err != nil && !errors.Is(err, migrate.ErrNoChange) {
			t.Fatal(err)
		}
	}
	exec := func(query string) {
		t.Helper()
		if _, err := pool.Exec(ctx, query); err != nil {
			t.Fatal(err)
		}
	}
	migrateTo(83)
	exec(`INSERT INTO documents(id,slug,title,markdown_content) VALUES (10,'example','Example','## Answer');
  INSERT INTO document_concepts(id,slug,title,title_key) VALUES (10,'term','Term','term');
  INSERT INTO document_concept_assignments(document_id,edition,concept_id,question,heading_id)
  VALUES (10,'draft',10,'Example question','section-Answer')`)
	migrateTo(84)
	var unique bool
	if err := pool.QueryRow(ctx, `SELECT heading_was_unique FROM document_concept_assignments WHERE document_id=10`).Scan(&unique); err != nil || unique {
		t.Fatalf("legacy assignment must have unknown uniqueness: %v %v", unique, err)
	}
	exec(`UPDATE document_concept_assignments SET heading_was_unique=true WHERE document_id=10`)
	migrateTo(83)
	var heading, question string
	if err := pool.QueryRow(ctx, `SELECT heading_id,question FROM document_concept_assignments WHERE document_id=10`).Scan(&heading, &question); err != nil || heading != "section-Answer" || question != "Example question" {
		t.Fatalf("rollback changed editor data: %q %q %v", heading, question, err)
	}
}
