package database

import (
	"os"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestWorkShelfStatsMigration(t *testing.T) {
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

	at := func(version uint) {
		t.Helper()
		if err := m.Migrate(version); err != nil {
			t.Fatal(err)
		}
	}
	exec := func(statement string) {
		t.Helper()
		if _, err := pool.Exec(ctx, statement); err != nil {
			t.Fatal(err)
		}
	}
	check := func(statement string) {
		t.Helper()
		var ok bool
		if err := pool.QueryRow(ctx, statement).Scan(&ok); err != nil || !ok {
			t.Fatalf("%s: got %v, %v", statement, ok, err)
		}
	}

	at(92)
	exec(`
		INSERT INTO users (id,email,password_hash,role) VALUES (710,'migration@test.local','x','administrator');
		INSERT INTO editions (id,title,slug) VALUES (711,'Издание','migration');
		INSERT INTO works (id,title,file_path,owner_id,edition_id,volume_number) VALUES
		    (712,'Том','book.pdf',710,711,1),(713,'Пустой том','empty.pdf',710,711,2);
		INSERT INTO chapters (id,work_id,title,type,start_page,end_page,order_number,is_apparatus,closed) VALUES
		    (715,712,'Глава','chapter',1,3,1,false,true),
		    (716,712,'Примечания','chapter',4,4,2,true,false);
		INSERT INTO chapters (id,work_id,parent_id,title,type,start_page,end_page,order_number) VALUES
		    (717,712,715,'Подглава','chapter',2,3,3);
		INSERT INTO pages (id,work_id,page_number,preview_path,content_markdown,status) VALUES
		    (718,712,3,'preview.png','Скрытый текст','вычитана'),
		    (719,712,4,'next.png','Открытый текст','вычитывается');
	`)
	checkSource := func() {
		t.Helper()
		check(`SELECT (SELECT count(*) FROM works WHERE id IN (712,713)) = 2
		   AND (SELECT count(*) FROM chapters WHERE work_id=712) = 3
		   AND EXISTS (SELECT FROM hidden_pages WHERE id=718 AND content_markdown='Скрытый текст')
		   AND EXISTS (SELECT FROM pages WHERE id=719 AND content_markdown='Открытый текст')`)
	}
	checkStats := func() {
		t.Helper()
		check(`SELECT NOT EXISTS (SELECT FROM work_shelf_stats_mismatches())
		   AND (SELECT count(*) FROM work_page_status_counts) = 1
		   AND EXISTS (SELECT FROM work_page_status_counts WHERE work_id=712 AND status='вычитывается' AND cnt=1)
		   AND EXISTS (SELECT FROM work_chapter_stats WHERE work_id=713 AND chapters_total=0 AND body_pages=0)
		   AND EXISTS (SELECT FROM work_chapter_stats WHERE work_id=712 AND chapters_total=2 AND body_pages=3)`)
	}
	at(93)
	checkSource()
	checkStats()

	exec(`DELETE FROM work_chapter_stats WHERE work_id=713;
	      INSERT INTO work_page_status_counts VALUES (713,'вычитывается',1);
	      UPDATE work_page_status_counts SET cnt=42 WHERE work_id=712`)
	check(`SELECT (SELECT count(*) FROM work_shelf_stats_mismatches())=3
		   AND (SELECT count(*) FROM work_shelf_stats_mismatches(713))=2`)
	exec(`SELECT rebuild_work_shelf_stats(713)`)
	check(`SELECT (SELECT count(*) FROM work_shelf_stats_mismatches())=1
		   AND NOT EXISTS (SELECT FROM work_shelf_stats_mismatches(713))`)
	exec(`SELECT rebuild_work_shelf_stats()`)
	checkStats()

	at(92)
	check(`SELECT to_regclass('work_chapter_stats') IS NULL
		   AND to_regclass('work_page_status_counts') IS NULL`)
	checkSource()
	at(93)
	checkSource()
	checkStats()
}
