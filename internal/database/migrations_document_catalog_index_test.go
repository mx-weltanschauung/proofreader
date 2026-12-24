package database

import (
	"os"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestDocumentCatalogIndexMigration(t *testing.T) {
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
	exec(`INSERT INTO document_concepts(id,slug,title,title_key) VALUES (10,'term','Term','term');
 INSERT INTO index_concepts(id,slug,title,sort_key,title_key) VALUES (20,'index','Index','index','index')`)
	migrateTo(82)
	exec("INSERT INTO document_concept_index_links VALUES (10,20)")
	exec("DELETE FROM index_concepts WHERE id=20")
	var count int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM document_concept_index_links").Scan(&count); err != nil || count != 0 {
		t.Fatalf("links: %d %v", count, err)
	}
	exec(`INSERT INTO index_concepts(id,slug,title,sort_key,title_key) VALUES (20,'index','Index','index','index');
 INSERT INTO document_concept_index_links VALUES (10,20)`)
	migrateTo(81)
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM document_concepts WHERE id=10").Scan(&count); err != nil || count != 1 {
		t.Fatalf("article concepts: %d %v", count, err)
	}
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM index_concepts WHERE id=20").Scan(&count); err != nil || count != 1 {
		t.Fatalf("index concepts: %d %v", count, err)
	}
	migrateTo(82)
}
