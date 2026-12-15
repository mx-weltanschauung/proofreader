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

func TestMeetingSessionMigration(t *testing.T) {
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
	up()
	var owner, id int64
	if err := pool.QueryRow(ctx, `INSERT INTO users (role, email, password_hash) VALUES ('reader','migration-meeting@example.test','-') RETURNING id`).Scan(&owner); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if _, err := pool.Exec(ctx, `DELETE FROM users WHERE id=$1`, owner); err != nil {
			t.Errorf("очистка тестового пользователя: %v", err)
		}
	}()
	if err := pool.QueryRow(ctx, `INSERT INTO meeting_sessions(owner_id,collection_id,meeting_id,meeting_date,program_revision,request_key)
 VALUES ($1,1,1,'2026-01-01',2,'migration') RETURNING id`, owner).Scan(&id); err != nil {
		t.Fatal(err)
	}
	if err := m.Migrate(76); err == nil || !strings.Contains(err.Error(), "шаг вниз 000077") {
		t.Fatalf("откат при живой встрече: %v", err)
	}
	if err := m.Force(77); err != nil {
		t.Fatal(err)
	}
	var got int64
	if err := pool.QueryRow(ctx, `SELECT id FROM meeting_sessions WHERE owner_id=$1`, owner).Scan(&got); err != nil || got != id {
		t.Fatalf("лист после отказа: %d %v", got, err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM users WHERE id=$1`, owner); err != nil {
		t.Fatal(err)
	}
	if err := m.Migrate(76); err != nil {
		t.Fatal(err)
	}
	up()
}
