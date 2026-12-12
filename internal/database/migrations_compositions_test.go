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

func TestCompositionsMigration(t *testing.T) {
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
		if err := m.Migrate(version); err != nil && !errors.Is(err, migrate.ErrNoChange) {
			t.Fatal(err)
		}
		if got, dirty, err := m.Version(); err != nil || dirty || got != version {
			t.Fatalf("version=%d dirty=%v: %v", got, dirty, err)
		}
	}
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	at(69)
	var first, second, translation, owner int64
	err = pool.QueryRow(ctx, `
		WITH u AS (INSERT INTO users (role,nickname,password_hash) VALUES ('editor','migration-compositions','x') RETURNING id),
		w AS (INSERT INTO works (title,file_path,owner_id)
		      SELECT 'Том ' || n,'fixture.pdf',u.id FROM u,generate_series(1,2) n RETURNING id),
		c AS (INSERT INTO chapters (work_id,title,start_page,end_page,type,order_number)
		      SELECT id,'Очерк',1,1,'story',1 FROM w RETURNING id,work_id),
		p AS (INSERT INTO publication_editions (first_chapter_id,second_chapter_id,evidence)
		      SELECT min(id),max(id),'Сверены заглавия' FROM c RETURNING first_chapter_id,second_chapter_id),
		tr AS (INSERT INTO translations (source_work_id,language,title)
		       SELECT min(id),'es','Ensayo' FROM w RETURNING id)
		SELECT p.first_chapter_id,p.second_chapter_id,tr.id,u.id FROM p,tr,u`).Scan(&first, &second, &translation, &owner)
	if err != nil {
		t.Fatal(err)
	}
	defer exec("DELETE FROM users WHERE id=$1", owner)
	checkLegacy := func() {
		t.Helper()
		var evidence, title string
		err := pool.QueryRow(ctx, `SELECT evidence, title FROM publication_editions, translations
			WHERE first_chapter_id=$1 AND second_chapter_id=$2 AND translations.id=$3`,
			first, second, translation).Scan(&evidence, &title)
		if err != nil || evidence != "Сверены заглавия" || title != "Ensayo" {
			t.Fatalf("legacy data: %q, %q, %v", evidence, title, err)
		}
	}
	at(70)
	checkLegacy()
	var count int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM compositions").Scan(&count); err != nil || count != 0 {
		t.Fatalf("initial compositions: %d, %v", count, err)
	}

	var card, other int64
	for _, id := range []*int64{&card, &other} {
		if err := pool.QueryRow(ctx, "INSERT INTO compositions(title) VALUES ('Очерк') RETURNING id").Scan(id); err != nil {
			t.Fatal(err)
		}
	}
	const insert = `INSERT INTO composition_publications (chapter_id,composition_id,language,kind,extent,evidence,
		checked_work_id,checked_title,checked_start,checked_end)
		SELECT id,$2,'ru',$3,'unknown',$4,work_id,title,start_page,end_page FROM chapters WHERE id=$1`
	exec(insert, first, card, "unknown", "Сверено")
	for _, tc := range []struct {
		chapter, card  int64
		kind, evidence string
	}{
		{first, other, "unknown", "Сверено"}, {second, card, "invalid", "Сверено"}, {second, card, "unknown", " "},
	} {
		if _, err := pool.Exec(ctx, insert, tc.chapter, tc.card, tc.kind, tc.evidence); err == nil {
			t.Fatalf("accepted invalid member: %+v", tc)
		}
	}
	down, err := os.ReadFile("migrations/000070_add_compositions.down.sql")
	if err != nil {
		t.Fatal(err)
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	_, err = tx.Exec(ctx, string(down))
	_ = tx.Rollback(ctx)
	if err == nil || !strings.Contains(err.Error(), "compositions") {
		t.Fatalf("down with compositions: %v", err)
	}
	exec("DELETE FROM compositions")
	at(69)
	checkLegacy()
	at(70)
	checkLegacy()
}
