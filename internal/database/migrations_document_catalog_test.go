package database

import (
	"os"
	"strings"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestDocumentCatalogMigration(t *testing.T) {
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
		if err := m.Migrate(version); err != nil && err != migrate.ErrNoChange {
			t.Fatal(err)
		}
	}
	exec := func(query string) {
		t.Helper()
		if _, err := pool.Exec(ctx, query); err != nil {
			t.Fatal(err)
		}
	}
	migrateTo(81)
	exec(`INSERT INTO documents
        (id, title, markdown_content, slug, published_title, published_markdown,
         published_at, was_published, publication_revision, version_no, history_from_version)
        VALUES (10, 'Example', 'Draft', 'example', 'Example', 'Published',
                now(), true, 2, 1, 1);
        INSERT INTO document_publications
        (document_id, version_no, publication_revision, first_published_at, published_at,
         title, markdown_content, change_note)
        SELECT id, version_no, publication_revision, published_at, published_at,
               published_title, published_markdown, 'Existing history'
        FROM documents WHERE id = 10`)
	migrateTo(82)
	migrateTo(81)
	migrateTo(82)
	var note string
	if err := pool.QueryRow(ctx, `SELECT change_note FROM document_publications
		WHERE document_id = 10 AND version_no = 1`).Scan(&note); err != nil || note != "Existing history" {
		t.Fatalf("existing publication history: note=%q, error=%v", note, err)
	}
	exec(`INSERT INTO document_sections (id,slug,title,title_key) VALUES (1,'subject','Subject','subject');
 INSERT INTO document_concepts (id,slug,title,title_key) VALUES (1,'one','One','one'),(2,'two','Two','two');
 INSERT INTO document_catalog_state (document_id) VALUES (10);
 INSERT INTO document_section_memberships VALUES (10,'draft',1);
 INSERT INTO document_concept_assignments (document_id,edition,concept_id,is_primary) VALUES (10,'draft',1,true)`)
	for _, query := range []string{
		"INSERT INTO document_section_memberships VALUES (10,'draft',1)",
		"INSERT INTO document_section_memberships VALUES (10,'other',1)",
		"INSERT INTO document_concept_assignments (document_id,edition,concept_id,is_primary) VALUES (10,'draft',2,true)",
		"UPDATE document_catalog_state SET draft_text_version='example' WHERE document_id=10",
		"DELETE FROM document_concepts WHERE id=1",
	} {
		if _, err := pool.Exec(ctx, query); err == nil {
			t.Errorf("accepted %s", query)
		}
	}
	exec("DELETE FROM documents WHERE id=10")
	for _, table := range []string{"document_catalog_state", "document_section_memberships", "document_concept_assignments"} {
		var count int
		if err := pool.QueryRow(ctx, "SELECT count(*) FROM "+table).Scan(&count); err != nil || count != 0 {
			t.Fatalf("%s: count %d, error %v", table, count, err)
		}
	}
	if err := m.Steps(-1); err == nil || !strings.Contains(err.Error(), "document catalog still contains editorial data") {
		t.Fatalf("expected rollback refusal, got %v", err)
	}
}
