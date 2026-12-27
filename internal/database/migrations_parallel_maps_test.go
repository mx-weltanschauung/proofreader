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

func TestParallelMapsMigration(t *testing.T) {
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

	at(87)
	var card, a, b, owner int64
	err = pool.QueryRow(ctx, `
		WITH u AS (INSERT INTO users (role,nickname,password_hash) VALUES ('editor','migration-parallel','x') RETURNING id),
		w AS (INSERT INTO works (title,file_path,owner_id) SELECT 'Том','fixture.pdf',id FROM u RETURNING id),
		chap AS (INSERT INTO chapters (work_id,title,start_page,end_page,type,order_number)
		  SELECT id,'Очерк ' || n,n,n,'story',n FROM w,generate_series(1,2) n RETURNING *),
		comp AS (INSERT INTO compositions(title) VALUES ('Очерк') RETURNING id),
		vers AS (INSERT INTO composition_versions (composition_id,position,language,kind,inherited_chapter_id)
		   SELECT comp.id,chap.order_number,'ru','unknown',chap.id FROM comp,chap RETURNING *),
		member AS (INSERT INTO composition_publications (composition_id,chapter_id,version_id,language,kind,extent,evidence,
		   checked_work_id,checked_title,checked_start,checked_end)
		   SELECT vers.composition_id,chap.id,vers.id,'ru','unknown','unknown','Сверено',work_id,chap.title,start_page,end_page
		   FROM vers JOIN chap ON chap.id=vers.inherited_chapter_id),
		tr AS (INSERT INTO translations(source_work_id,language,title) SELECT id,'es','Ensayo' FROM w),
		p AS (INSERT INTO publication_editions(first_chapter_id,second_chapter_id,evidence)
		     SELECT min(id),max(id),'Сверено' FROM chap)
		SELECT comp.id,(SELECT min(id) FROM chap),(SELECT max(id) FROM chap),u.id FROM comp,u`).
		Scan(&card, &a, &b, &owner)
	if err != nil {
		t.Fatal(err)
	}
	defer exec("DELETE FROM users WHERE id=$1", owner)
	defer exec("DELETE FROM compositions WHERE id=$1", card)
	const insert = `INSERT INTO parallel_maps (composition_id,chapter_a,chapter_b,revision,entries,work_a,start_a,end_a,work_b,start_b,end_b)
		VALUES ($1,$2,$3,1,'{"start":null,"end":null,"points":[],"gaps":[]}',1,1,1,1,2,2)`
	at(88)
	exec(insert, card, a, b)
	if _, err := pool.Exec(ctx, insert, card, b, a); err == nil {
		t.Fatal("accepted reversed pair")
	}
	down, err := os.ReadFile("migrations/000088_parallel_maps.down.sql")
	if err != nil {
		t.Fatal(err)
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	_, err = tx.Exec(ctx, string(down))
	_ = tx.Rollback(ctx)
	if err == nil || !strings.Contains(err.Error(), "parallel_maps") {
		t.Fatalf("down with maps: %v", err)
	}
	exec("DELETE FROM composition_publications WHERE chapter_id=$1", b)
	var count int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM parallel_maps WHERE composition_id=$1", card).Scan(&count); err != nil || count != 0 {
		t.Fatalf("map after detach: %d %v", count, err)
	}
	at(87)
	at(88)
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM publication_editions p, translations tr, composition_publications cp
		JOIN composition_versions v ON v.id=cp.version_id AND v.composition_id=cp.composition_id
		WHERE p.first_chapter_id=$1 AND p.second_chapter_id=$2 AND tr.title='Ensayo' AND cp.chapter_id=$1`, a, b).Scan(&count); err != nil || count < 1 {
		t.Fatalf("legacy data: %d %v", count, err)
	}
}
