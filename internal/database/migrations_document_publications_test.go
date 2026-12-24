package database

import (
	"os"
	"strings"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestDocumentPublicationsMigration(t *testing.T) {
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
	if err := m.Migrate(79); err != nil {
		t.Fatal(err)
	}

	_, err = pool.Exec(ctx, `
		INSERT INTO documents (id, slug, title, markdown_content, published_title, published_markdown,
		    published_at, was_published, publication_revision)
		VALUES
		    (1, 'draft-over-live', 'Черновик', E'Черновая вклейка\n\n<cut id="12">', 'Одобрено',
		        E'Текст\n\n<cut id="11">\r\n\r\n<cut id="11" />\n\n<cut id="99">\n\n<cut id="9223372036854775808">\n\nНе отдельно\n<cut id="12">',
		        '2026-12-01T00:00:00Z', true, 7),
		    (2, 'taken-down', 'Снято', 'Черновик', 'Ранее опубликовано', 'Старый текст', NULL, true, 9);
		INSERT INTO document_cuts (id, document_id, start_offset, end_offset, head_quote, tail_quote,
		    start_hash, end_hash, source_title)
		VALUES (11, 1, 0, 0, '', '', '', '', 'Вклейка'), (12, 1, 0, 0, '', '', '', '', 'Черновая вклейка');
	`)
	if err != nil {
		t.Fatal(err)
	}
	if err := m.Migrate(80); err != nil {
		t.Fatal(err)
	}
	var migrated bool
	err = pool.QueryRow(ctx, `
		SELECT p.title = d.published_title AND p.markdown_content = d.published_markdown
		    AND p.first_published_at = d.published_at AND p.published_at = d.published_at
		    AND p.version_no = 1 AND p.publication_revision = 7 AND d.history_from_version = 1
		    AND d.create_new_version AND d.draft_change_note IS NULL
		    AND (SELECT array_agg(cut_id) FROM document_publication_cuts) = ARRAY[11::bigint]
		    AND (SELECT count(*) FROM document_publications) = 1
		    AND (SELECT version_no = 0 AND publication_revision = 9 FROM documents WHERE id=2)
		FROM documents d JOIN document_publications p ON p.document_id=d.id WHERE d.id=1
	`).Scan(&migrated)
	if err != nil || !migrated {
		t.Fatalf("проверка переноса: %v, %v", migrated, err)
	}
	if err := m.Steps(-1); err != nil {
		t.Fatalf("откат исходного переноса: %v", err)
	}
	if err := m.Migrate(80); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE document_publications SET published_at=published_at + interval '1 minute'`); err != nil {
		t.Fatal(err)
	}
	if err := m.Steps(-1); err == nil || !strings.Contains(err.Error(), "history or draft choices would be lost") {
		t.Fatalf("ожидался отказ отката после исправления: %v", err)
	}
}
