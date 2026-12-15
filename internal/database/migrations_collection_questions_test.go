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

func TestCollectionQuestionsMigration(t *testing.T) {
	dsn := os.Getenv("PROOFREADER_TEST_DB_URL")
	if dsn == "" || os.Getenv("PROOFREADER_MIGRATE_TEST") != "1" {
		t.Skip("requires disposable migration database")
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
	defer m.Close()
	up := func() {
		if err := m.Up(); err != nil && !errors.Is(err, migrate.ErrNoChange) {
			t.Fatal(err)
		}
	}
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	up()
	clearDownRefusals(ctx, t, pool)
	if err := m.Migrate(75); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		t.Fatal(err)
	}
	var collection, meeting, item int64
	if err := pool.QueryRow(ctx, `INSERT INTO collections(title,slug) VALUES ('Пример','migration-questions') RETURNING id`).Scan(&collection); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if _, err := pool.Exec(ctx, `DELETE FROM collections WHERE id=$1`, collection); err != nil {
			t.Errorf("очистка тестовой подборки: %v", err)
		}
	}()
	const legacy = "Первый абзац?\n\nПродолжение? "
	if err := pool.QueryRow(ctx, `INSERT INTO collection_meetings(collection_id,position,title,question)
 VALUES($1,1,'Занятие',$2) RETURNING id`, collection, legacy).Scan(&meeting); err != nil {
		t.Fatal(err)
	}
	exec(`INSERT INTO collection_meetings(collection_id,position,title,question) VALUES($1,2,'Без вопросов','')`, collection)
	if err := pool.QueryRow(ctx, `INSERT INTO collection_items(collection_id,kind,order_number,meeting_position,snapshot_title,snapshot_author)
 VALUES($1,'work',1,1,'Текст','') RETURNING id`, collection).Scan(&item); err != nil {
		t.Fatal(err)
	}
	up()
	var count int
	var body string
	if err := pool.QueryRow(ctx, `SELECT count(*),coalesce(max(q.body),'') FROM collection_meetings m
 JOIN collection_questions q ON q.meeting_id=m.id WHERE m.collection_id=$1`, collection).Scan(&count, &body); err != nil || count != 1 || body != legacy {
		t.Fatalf("перенос: %d %q %v", count, body, err)
	}
	for _, change := range []struct {
		add, remove string
		linked      bool
	}{
		{`INSERT INTO collection_questions(meeting_id,position,body) VALUES($1,2,'Второй')`, `DELETE FROM collection_questions WHERE meeting_id=$1 AND position=2`, false},
		{`INSERT INTO collection_question_items(question_id,item_id) SELECT id,$2 FROM collection_questions WHERE meeting_id=$1`, `DELETE FROM collection_question_items WHERE item_id=$2 AND question_id IN (SELECT id FROM collection_questions WHERE meeting_id=$1)`, true},
	} {
		args := []any{meeting}
		if change.linked {
			args = append(args, item)
		}
		exec(change.add, args...)
		if err := m.Migrate(75); err == nil || !strings.Contains(err.Error(), "шаг вниз 000076") {
			t.Fatalf("нужен отказ отката: %v", err)
		}
		if err := m.Force(76); err != nil {
			t.Fatal(err)
		}
		exec(change.remove, args...)
	}
	if err := m.Migrate(75); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT question FROM collection_meetings WHERE id=$1`, meeting).Scan(&body); err != nil || body != legacy {
		t.Fatalf("откат: %q %v", body, err)
	}
	up()
}
