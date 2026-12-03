package database

import (
	"context"
	"errors"
	"os"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestHelpFollowupMigratesAnAcceptedLegacyRequest(t *testing.T) {
	dsn := os.Getenv("PROOFREADER_TEST_DB_URL")
	if dsn == "" || os.Getenv("PROOFREADER_MIGRATE_TEST") != "1" {
		t.Skip("requires a throwaway DB")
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
		if current, dirty, err := m.Version(); err != nil || dirty || current != version {
			t.Fatalf("migration version=%d, dirty=%v: %v", current, dirty, err)
		}
	}
	at(59)
	var request, part, offer, author, executor int64
	err = pool.QueryRow(ctx, `
		WITH a AS (
			INSERT INTO users (role, nickname, password_hash) VALUES ('reader','legacy-help-author','x') RETURNING id
		), b AS (
			INSERT INTO users (role, nickname, password_hash) VALUES ('reader','legacy-help-helper','x') RETURNING id
		), w AS (
			INSERT INTO works (title,file_path,owner_id) SELECT 'Том','fixture.pdf',id FROM a RETURNING id
		), r AS (
			INSERT INTO help_requests (author_id,publication_key,kind,title,description,work_id,moderation_status)
			SELECT a.id,gen_random_uuid(),'proofread','Прежняя просьба','Сверка',w.id,'approved' FROM a,w RETURNING id
		), p AS (
			INSERT INTO help_parts (request_id) SELECT id FROM r RETURNING id
		), o AS (
			INSERT INTO help_offers (part_id,user_id,body,result)
			SELECT p.id,b.id,'Проверю текст','Текст совпал' FROM p,b RETURNING id
		)
		SELECT r.id,p.id,o.id,a.id,b.id FROM r,p,o,a,b`).Scan(&request, &part, &offer, &author, &executor)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _, _ = pool.Exec(ctx, "DELETE FROM users WHERE id IN ($1,$2)", author, executor) }()
	if _, err := pool.Exec(ctx, `UPDATE help_parts SET state='accepted',selected_offer_id=$2 WHERE id=$1`, part, offer); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO help_notifications (user_id,request_id,part_id,event) VALUES ($1,$2,$3,'accept')`,
		executor, request, part); err != nil {
		t.Fatal(err)
	}
	check := func() {
		t.Helper()
		var result string
		var notification bool
		err := pool.QueryRow(ctx, `
			SELECT o.result,EXISTS (SELECT 1 FROM help_notifications n WHERE n.part_id=p.id AND n.user_id=$4 AND n.event='accept')
			FROM help_visible_requests r JOIN help_parts p ON p.request_id=r.id
			JOIN help_offers o ON o.id=p.selected_offer_id
			WHERE r.id=$1 AND p.id=$2 AND o.id=$3 AND p.state='accepted'`,
			request, part, offer, executor).Scan(&result, &notification)
		if err != nil || result != "Текст совпал" || !notification {
			t.Fatalf("legacy result or notification changed: %q, %t, %v", result, notification, err)
		}
	}
	at(62)
	check()
	at(59)
	check()
	at(62)
	check()
}
