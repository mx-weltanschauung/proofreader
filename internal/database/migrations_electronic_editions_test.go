package database

import (
	"context"
	"os"
	"strings"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestElectronicEditionsMigration(t *testing.T) {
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
	at := func(v uint) {
		t.Helper()
		if err := m.Migrate(v); err != nil {
			t.Fatal(err)
		}
	}
	exec := func(sql string) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	downRefuses := func() {
		t.Helper()
		if err := m.Steps(-1); err == nil || !strings.Contains(err.Error(), "electronic editions") {
			t.Fatalf("down: %v", err)
		}
		if v, dirty, err := m.Version(); err != nil || v != 72 || !dirty {
			t.Fatalf("version=%d dirty=%v: %v", v, dirty, err)
		}
		if err := m.Force(73); err != nil {
			t.Fatal(err)
		}
	}
	at(72)
	exec(`
		INSERT INTO users (id,email,password_hash,role) VALUES (10,'fixture@test.local','x','editor');
		INSERT INTO works (title,file_path,owner_id) VALUES ('Том','fixture.pdf',10), ('Без файла','',10);
		INSERT INTO compositions (id,title) VALUES (10,'Очерк'), (20,'Доклад');
		INSERT INTO composition_versions (id,composition_id,position,language,kind)
			VALUES (11,10,1,'ru','original_language'), (21,20,1,'ru','original_language');
	`)
	at(73)
	at(72)
	at(73)
	if _, err := pool.Exec(ctx, `INSERT INTO electronic_drafts
		(actor_id,composition_id,composition_revision,version_id,title,language,source,sections)
		VALUES (10,10,1,21,'Очерк','ru','Архив','[{"markdown":"Текст"}]')`); err == nil {
		t.Fatal("foreign version was accepted")
	}
	exec(`INSERT INTO electronic_drafts
		(actor_id,composition_id,composition_revision,version_id,title,language,source,sections)
		VALUES (10,10,1,11,'Очерк','ru','Архив','[{"markdown":"Текст"}]')`)
	downRefuses()
	var works, electronic, drafts int
	err = pool.QueryRow(ctx, `SELECT count(*), count(*) FILTER (WHERE electronic),
		(SELECT count(*) FROM electronic_drafts) FROM works`).Scan(&works, &electronic, &drafts)
	if err != nil || works != 2 || electronic != 0 || drafts != 1 {
		t.Fatalf("works=%d electronic=%d drafts=%d: %v", works, electronic, drafts, err)
	}
	exec(`DELETE FROM electronic_drafts;
		INSERT INTO works (title,file_path,owner_id,electronic) VALUES ('Электронный текст','',10,true)`)
	downRefuses()
	exec(`DELETE FROM works WHERE electronic`)
	at(72)
}
