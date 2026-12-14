package database

import (
	"context"
	"os"
	"strings"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestCompositionVersionsMigration(t *testing.T) {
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
		if got, dirty, err := m.Version(); err != nil || dirty || got != version {
			t.Fatalf("version=%d dirty=%v: %v", got, dirty, err)
		}
	}
	exec := func(sql string) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	at(70)
	at(71)
	at(70)
	exec(`
  INSERT INTO users (id,role,nickname,password_hash) VALUES (10,'editor','fixture','x');
  INSERT INTO works (id,title,file_path,owner_id) VALUES (10,'Сборник','fixture.pdf',10);
  INSERT INTO chapters (id,work_id,title,start_page,end_page,type,order_number)
  VALUES (100,10,'Очерк',1,1,'story',1),(101,10,'Очерк',2,2,'story',2),(102,10,'Дневник',3,3,'story',3);
  INSERT INTO publication_editions(first_chapter_id,second_chapter_id,evidence) VALUES (100,101,'Сверены заглавия');
  INSERT INTO compositions (id,title,date_text,revision) VALUES (20,'Очерк','1923',4),(21,'Дневник','',1);
  INSERT INTO composition_publications (chapter_id,composition_id,language,kind,extent,translator,evidence,
     checked_work_id,checked_title,checked_start,checked_end,confirmed_by)
  SELECT id,CASE WHEN id=102 THEN 21 ELSE 20 END,'ru','translation','full','И. Волкова','Сверено',
     work_id,title,start_page,end_page,10 FROM chapters;`)
	at(71)
	check := func() {
		t.Helper()
		var state, date, written, first string
		var revision int
		if err := pool.QueryRow(ctx, `SELECT state,date_text,written_date,first_published_date,revision
    FROM compositions WHERE id=20`).Scan(&state, &date, &written, &first, &revision); err != nil ||
			state != "linked" || date != "1923" || written != "" || first != "" || revision != 4 {
			t.Fatalf("card: %q %q %q %q rev=%d: %v", state, date, written, first, revision, err)
		}
		var versions, intact, legacy int
		if err := pool.QueryRow(ctx, `SELECT
    (SELECT count(*) FROM composition_versions WHERE composition_id=20),
    (SELECT count(*) FROM composition_publications WHERE composition_id=20 AND chapter_id IN (100,101)
       AND translator='И. Волкова' AND confirmed_by=10 AND evidence='Сверено'),
    (SELECT count(*) FROM publication_editions WHERE first_chapter_id=100 AND second_chapter_id=101 AND evidence='Сверены заглавия')`).
			Scan(&versions, &intact, &legacy); err != nil || versions != 2 || intact != 2 || legacy != 1 {
			t.Fatalf("versions=%d links=%d legacy=%d: %v", versions, intact, legacy, err)
		}
	}
	check()
	if _, err := pool.Exec(ctx, `UPDATE composition_publications SET version_id=(SELECT id FROM composition_versions
    WHERE composition_id=21) WHERE chapter_id=100`); err == nil {
		t.Fatal("accepted a version from another composition")
	}
	exec(`UPDATE compositions SET description='Сохраняемая справка' WHERE id=20`)
	if err := m.Steps(-1); err == nil || !strings.Contains(err.Error(), "composition versions") {
		t.Fatalf("down: %v", err)
	}
	if version, dirty, err := m.Version(); err != nil || version != 70 || !dirty {
		t.Fatalf("version=%d dirty=%v: %v", version, dirty, err)
	}
	check()
	var description string
	if err := pool.QueryRow(ctx, `SELECT description FROM compositions WHERE id=20`).Scan(&description); err != nil || description != "Сохраняемая справка" {
		t.Fatalf("description %q: %v", description, err)
	}
}
