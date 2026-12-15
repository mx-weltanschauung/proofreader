package database

import (
	"errors"
	"os"
	"strings"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	migratedb "github.com/golang-migrate/migrate/v4/database"
	"github.com/jackc/pgx/v5/pgxpool"
)

const dropUnusedWorkMetadataVersion = 75

func TestDropUnusedWorkMetadataMigration(t *testing.T) {
	dsn := os.Getenv("PROOFREADER_TEST_DB_URL")
	if dsn == "" || os.Getenv("PROOFREADER_MIGRATE_TEST") != "1" {
		t.Skip("requires a throwaway migration DB")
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

	exec := func(t *testing.T, sql string) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	query := func(t *testing.T, sql string) string {
		t.Helper()
		var result string
		if err := pool.QueryRow(ctx, sql).Scan(&result); err != nil {
			t.Fatal(err)
		}
		return result
	}
	at := func(t *testing.T, version uint) {
		t.Helper()
		if err := m.Migrate(version); err != nil {
			t.Fatal(err)
		}
	}
	objects := func(t *testing.T) string {
		t.Helper()
		return query(t, `
			SELECT coalesce(string_agg(relname, ', ' ORDER BY relname), '')
			FROM pg_class WHERE relnamespace = 'public'::regnamespace
			  AND relname IN ('categories', 'work_categories', 'status_history',
			    'categories_id_seq', 'status_history_id_seq', 'categories_pkey',
			    'categories_name_key', 'categories_slug_key', 'idx_categories_slug',
			    'work_categories_pkey', 'idx_work_categories_work', 'idx_work_categories_category',
			    'status_history_pkey', 'idx_status_history_entity', 'idx_status_history_user',
			    'idx_status_history_created')
		`)
	}
	assertDropped := func(t *testing.T) {
		t.Helper()
		if got := objects(t); got != "" {
			t.Errorf("после удаления остались объекты: %s", got)
		}
	}

	// Новая база проходит всю цепочку до удаления таблиц.
	at(t, dropUnusedWorkMetadataVersion)
	assertDropped(t)
	if err := m.Steps(-1); err != nil {
		t.Fatal(err)
	}
	previous, dirty, err := m.Version()
	if err != nil || dirty {
		t.Fatalf("после отката версия %d, dirty=%v: %v", previous, dirty, err)
	}
	restoredObjects := objects(t)
	const expectedObjects = "categories, categories_id_seq, categories_name_key, categories_pkey, categories_slug_key, " +
		"idx_categories_slug, idx_status_history_created, idx_status_history_entity, idx_status_history_user, " +
		"idx_work_categories_category, idx_work_categories_work, status_history, status_history_id_seq, " +
		"status_history_pkey, work_categories, work_categories_pkey"
	if restoredObjects != expectedObjects {
		t.Fatalf("после отката восстановлены объекты: %s", restoredObjects)
	}

	exec(t, `INSERT INTO users (id, email, password_hash, role)
		VALUES (10, 'fixture@test.local', 'x', 'editor');
		INSERT INTO works (id, title, file_path, owner_id)
		VALUES (10, 'Том', 'fixture.pdf', 10)`)
	work := query(t, `SELECT to_jsonb(works)::text FROM works WHERE id = 10`)
	const category = "INSERT INTO categories (name, slug) VALUES ('Раздел', 'section');"
	fixtures := []struct {
		table string
		sql   string
	}{
		{"status_history", "INSERT INTO status_history (entity_type, entity_id, status, user_id) VALUES ('work', 10, 'draft', 10)"},
		{"categories", category},
		{"work_categories", category + "INSERT INTO work_categories (work_id, category_id) SELECT 10, id FROM categories"},
	}
	snapshot := func(t *testing.T) string {
		t.Helper()
		return query(t, `SELECT jsonb_build_array(
		    (SELECT jsonb_agg(c) FROM categories c),
		    (SELECT jsonb_agg(wc) FROM work_categories wc),
		    (SELECT jsonb_agg(sh) FROM status_history sh))::text`)
	}
	assertRefused := func(t *testing.T, reason string) {
		t.Helper()
		err := m.Migrate(dropUnusedWorkMetadataVersion)
		var migrationError migratedb.Error
		if !errors.As(err, &migrationError) || !strings.Contains(migrationError.Err, reason) {
			t.Fatalf("ожидался отказ %q, получено: %v", reason, err)
		}
		if version, dirty, err := m.Version(); err != nil || version != dropUnusedWorkMetadataVersion || !dirty {
			t.Fatalf("версия после отказа %d, dirty=%v: %v", version, dirty, err)
		}
		if got := objects(t); got != restoredObjects {
			t.Fatalf("после отказа изменился набор объектов: %s", got)
		}
		if err := m.Force(int(previous)); err != nil {
			t.Fatal(err)
		}
	}
	for _, fixture := range fixtures {
		t.Run(fixture.table, func(t *testing.T) {
			exec(t, fixture.sql)
			before := snapshot(t)
			assertRefused(t, "таблица "+fixture.table+" содержит данные")
			if got := snapshot(t); got != before {
				t.Fatalf("после отказа изменились данные: %s", got)
			}
			exec(t, "TRUNCATE work_categories, categories, status_history")
		})
	}

	t.Run("зависимое представление", func(t *testing.T) {
		exec(t, "CREATE VIEW status_history_view AS SELECT id FROM status_history")
		assertRefused(t, "cannot drop table status_history")
		exec(t, "DROP VIEW status_history_view")
	})

	at(t, dropUnusedWorkMetadataVersion)
	assertDropped(t)
	if got := query(t, `SELECT to_jsonb(works)::text FROM works WHERE id = 10`); got != work {
		t.Errorf("удаление изменило работу: %s", got)
	}
}
