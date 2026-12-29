package database

import (
	"context"
	"os"
	"strings"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestHiddenPageMigrations(t *testing.T) {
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
	exec := func(statement string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, statement, args...); err != nil {
			t.Fatal(err)
		}
	}

	at(89)
	exec(`
		INSERT INTO users (id,email,password_hash,role) VALUES (710,'migration@test.local','x','administrator');
		INSERT INTO editions (id,title,slug,scans_hidden) VALUES (711,'Издание','migration',true);
		INSERT INTO works (id,title,file_path,owner_id,edition_id) VALUES
		    (712,'Том','book.pdf',710,711),(713,'Другая работа','other.pdf',710,NULL);
		INSERT INTO works (id,title,file_path,owner_id,parent_work_id,role)
		    VALUES (714,'Приложение','front.pdf',710,712,'front_matter');
		INSERT INTO chapters (id,work_id,title,type,start_page,end_page,order_number,closed,scans_hidden) VALUES
		    (715,712,'Глава','chapter',1,3,1,true,false),
		    (716,712,'Соседняя глава','chapter',3,4,2,false,false),
		    (717,713,'Другая глава','chapter',1,1,1,false,true);
		INSERT INTO pages (id,work_id,page_number,preview_path,content_markdown,paragraph_start)
		    VALUES (718,712,3,'preview.png','Текст страницы','continue'),
		           (719,712,4,'next.png','Соседняя страница','auto');
		INSERT INTO page_versions (page_id,content_markdown,version_number,user_id)
		    VALUES (718,'Прежний текст',1,710);
		INSERT INTO note_scan_sources (work_id,page_number,note_label,scan_pages)
		    VALUES (712,3,'1',ARRAY[4]);
	`)

	at(90)
	var preserved bool
	if err := pool.QueryRow(ctx, `SELECT EXISTS (
		SELECT 1 FROM hidden_pages h JOIN page_keys k USING (id,work_id,page_number)
		JOIN page_versions v ON v.page_id=k.id JOIN note_scan_sources n USING (work_id,page_number)
		WHERE k.id=718 AND h.content_markdown='Текст страницы' AND h.preview_path='preview.png'
		  AND h.paragraph_start='continue' AND h.search_vector IS NOT NULL AND v.content_markdown='Прежний текст'
	) AND NOT EXISTS (SELECT 1 FROM pages WHERE id=718)
	  AND EXISTS (SELECT 1 FROM pages WHERE id=719)`).Scan(&preserved); err != nil || !preserved {
		t.Fatalf("перенос страницы и связей: %v, %v", preserved, err)
	}

	sqlFile := func(name string) string {
		t.Helper()
		data, err := os.ReadFile("migrations/" + name)
		if err != nil {
			t.Fatal(err)
		}
		return string(data)
	}
	refuses := func(name, message string) {
		t.Helper()
		tx, err := pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		_, err = tx.Exec(ctx, sqlFile(name))
		if rollbackErr := tx.Rollback(context.Background()); rollbackErr != nil {
			t.Fatal(rollbackErr)
		}
		if err == nil || !strings.Contains(err.Error(), message) {
			t.Fatalf("%s: expected %q, got %v", name, message, err)
		}
	}
	refuses("000090_hidden_pages.down.sql", "hidden pages")
	refuses("000091_work_scan_restrictions.up.sql", "Work IDs: 713")
	exec("UPDATE chapters SET scans_hidden=false WHERE id=717")
	at(92)
	var ids []int64
	if err := pool.QueryRow(ctx, "SELECT array_agg(id ORDER BY id) FROM works WHERE scans_hidden").Scan(&ids); err != nil ||
		len(ids) != 2 || ids[0] != 712 || ids[1] != 714 {
		t.Fatalf("перенос запретов сканов: %v, %v", ids, err)
	}
	exec("UPDATE works SET scans_hidden=false WHERE id=712")
	if err := pool.QueryRow(ctx, "SELECT scans_hidden FROM works WHERE id=714").Scan(&preserved); err != nil || !preserved {
		t.Fatalf("открытие сканов тома открыло приложение: %v, %v", preserved, err)
	}
	exec("DELETE FROM works WHERE id=712")
	if err := pool.QueryRow(ctx, "SELECT NOT EXISTS (SELECT 1 FROM page_keys WHERE work_id=712)").Scan(&preserved); err != nil || !preserved {
		t.Fatalf("адреса пережили удаление работы: %v, %v", preserved, err)
	}
}
