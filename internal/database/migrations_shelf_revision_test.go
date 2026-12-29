package database

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"proofreader/internal/repository"
)

func TestShelfRevisionMigration(t *testing.T) {
	dsn := os.Getenv("PROOFREADER_TEST_DB_URL")
	if dsn == "" || os.Getenv("PROOFREADER_MIGRATE_TEST") != "1" {
		t.Skip("requires a throwaway migration DB")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 45*time.Second)
	defer cancel()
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

	migrateTo := func(version uint) {
		t.Helper()
		if err := m.Migrate(version); err != nil && !errors.Is(err, migrate.ErrNoChange) {
			t.Fatal(err)
		}
	}
	exec := func(c interface {
		Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
	}, query string, args ...any) {
		t.Helper()
		if _, err := c.Exec(ctx, query, args...); err != nil {
			t.Fatalf("%s: %v", query, err)
		}
	}
	begin := func() pgx.Tx {
		t.Helper()
		tx, err := pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		return tx
	}
	rollback := func(tx pgx.Tx) {
		t.Helper()
		if err := tx.Rollback(context.Background()); err != nil && !errors.Is(err, pgx.ErrTxClosed) {
			t.Errorf("rollback: %v", err)
		}
	}
	finish := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	var owner, first, second int64
	repo := repository.NewWorkRepository(pool)
	read := func() int64 {
		t.Helper()
		rev, err := repo.ShelfRevision(ctx)
		if err != nil {
			t.Fatal(err)
		}
		return rev
	}
	want := func(revision int64) {
		t.Helper()
		if got := read(); got != revision {
			t.Fatalf("revision = %d, want %d", got, revision)
		}
	}

	migrateTo(93)
	finish(pool.QueryRow(ctx, `INSERT INTO users (email, password_hash, role)
		VALUES ('shelf-revision-test@test.local', 'x', 'administrator') RETURNING id`).Scan(&owner))
	seed := func(title string) int64 {
		t.Helper()
		var id int64
		finish(pool.QueryRow(ctx, `INSERT INTO works (title, file_path, owner_id)
			VALUES ($1, 'shelf-revision-test', $2) RETURNING id`, title, owner).Scan(&id))
		return id
	}
	first, second = seed("Первый том"), seed("Второй том")
	rename := "UPDATE works SET title = title || '*' WHERE id = $1"
	closeWork := "UPDATE works SET closed = TRUE WHERE id = $1 RETURNING title"

	for _, version := range []uint{93, 94} {
		migrateTo(version)
		t.Logf("schema %d", version)
		{
			for range 10 {
				func() {
					exec(pool, "UPDATE works SET closed = FALSE WHERE id = $1", second)
					importer, editor := begin(), begin()
					defer rollback(importer)
					defer rollback(editor)
					exec(importer, `INSERT INTO works (title, file_path, owner_id)
						VALUES ('Импорт', 'shelf-revision-import', $1)`, owner)

					// The close must return with the import still open. Keep its
					// work row locked until the import tries to change the title.
					blockCtx, stop := context.WithTimeout(ctx, 3*time.Second)
					defer stop()
					closedAt := time.Now()
					if _, err := editor.Exec(blockCtx, closeWork, second); err != nil {
						t.Fatalf("close waited on the unrelated import: %v", err)
					}
					closeDuration := time.Since(closedAt)
					renameAt := time.Now()
					done := make(chan error, 1)
					waiterPID := int32(importer.Conn().PgConn().PID())
					blockerPID := int32(editor.Conn().PgConn().PID())
					go func() {
						defer close(done)
						_, err := importer.Exec(blockCtx, rename, second)
						done <- err
					}()
					// Always join the goroutine before releasing its connection.
					defer func() {
						stop()
						for range done {
						}
					}()
					waitForShelfBlock(t, blockCtx, pool, waiterPID, blockerPID, done)
					waitObserved := time.Since(renameAt)
					finish(editor.Commit(ctx))
					finish(<-done)
					finish(importer.Commit(ctx))
					t.Logf("close=%s; import lock observed after %s; rename through commit=%s",
						closeDuration.Round(time.Microsecond), waitObserved.Round(time.Microsecond),
						time.Since(renameAt).Round(time.Microsecond))
				}()
			}
			exec(pool, "DELETE FROM works WHERE file_path = 'shelf-revision-import'")

			// A writes first and B must commit while A is open. An observer
			// uses a third connection for every read of the revision.
			a, b := begin(), begin()
			defer rollback(a)
			defer rollback(b)
			var before int64
			if version == 94 {
				before = read()
			}
			exec(a, rename, first)
			disjointCtx, stop := context.WithTimeout(ctx, 3*time.Second)
			defer stop()
			start := time.Now()
			_, err := b.Exec(disjointCtx, rename, second)
			finish(err)
			if version == 94 {
				want(before)
			}
			finish(b.Commit(disjointCtx))
			t.Logf("other work committed while A was open in %s", time.Since(start).Round(time.Microsecond))
			if version == 94 {
				want(before + 1)
			}
			finish(a.Commit(ctx))
			if version == 94 {
				want(before + 2)
			}
		}
	}

	t.Log("rollback, cascade, and truncate")
	{
		before := read()
		tx := begin()
		defer rollback(tx)
		exec(tx, rename, first)
		want(before)
		finish(tx.Rollback(ctx))
		want(before)

		exec(pool, `INSERT INTO pages (work_id, page_number, preview_path, status)
			VALUES ($1, 1, 'preview.png', 'не_вычитана')`, first)
		before = read()
		exec(pool, "UPDATE pages SET status = 'вычитана' WHERE work_id = $1", first)
		if read() <= before {
			t.Fatal("page status did not change the revision")
		}
		exec(pool, `INSERT INTO chapters (work_id, title, type, start_page, end_page, order_number)
			VALUES ($1, 'Глава', 'chapter', 1, 1, 1)`, first)
		before = read()
		exec(pool, "UPDATE chapters SET title = title || '*' WHERE work_id = $1", first)
		want(before + 1)

		before = read()
		tx = begin()
		defer rollback(tx)
		exec(tx, "TRUNCATE pages")
		want(before)
		finish(tx.Commit(ctx))
		if read() <= before {
			t.Fatal("TRUNCATE pages did not change the revision")
		}

		before = read()
		// users has no shelf trigger. Its cascading DELETE of works does.
		exec(pool, "DELETE FROM users WHERE id = $1", owner)
		if read() <= before {
			t.Fatal("cascading delete of works did not change the revision")
		}
		var remaining int
		finish(pool.QueryRow(ctx, "SELECT count(*) FROM works WHERE id IN ($1, $2)", first, second).Scan(&remaining))
		if remaining != 0 {
			t.Fatalf("found %d works after cascading delete", remaining)
		}
	}

	t.Log("fold concurrent with insert")
	{
		before := read()
		fold := begin()
		defer rollback(fold)
		var moved int64
		finish(fold.QueryRow(ctx, "SELECT fold_shelf_revision()").Scan(&moved))
		if moved != before || moved == 0 {
			t.Fatalf("moved %d markers, want %d", moved, before)
		}
		want(before)
		writeCtx, stop := context.WithTimeout(ctx, 3*time.Second)
		defer stop()
		_, err := pool.Exec(writeCtx, "INSERT INTO persons (name, slug, sort_key) VALUES ('Автор', 'shelf-revision-test', 'Автор')")
		finish(err)
		want(before + 1)
		finish(fold.Commit(ctx))
		want(before + 1)
	}

	migrateTo(93)
	if _, err := repo.ShelfRevision(ctx); err == nil {
		t.Fatal("revision survived down migration")
	}
	migrateTo(94)
	want(0)
	exec(pool, "UPDATE persons SET name = 'Автор после миграции' WHERE slug = 'shelf-revision-test'")
	want(1)
	exec(pool, "DELETE FROM persons WHERE slug = 'shelf-revision-test'")
}

func waitForShelfBlock(t *testing.T, ctx context.Context, pool *pgxpool.Pool, waiterPID, blockerPID int32, done <-chan error) {
	t.Helper()
	ticker := time.NewTicker(time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			t.Fatalf("import never waited on the work held by the close: %v", ctx.Err())
		case err := <-done:
			t.Fatalf("import finished before the close released the work: %v", err)
		case <-ticker.C:
			var blocked bool
			err := pool.QueryRow(ctx, "SELECT $2::int = ANY(pg_blocking_pids($1))", waiterPID, blockerPID).Scan(&blocked)
			if err != nil {
				t.Fatal(err)
			}
			if blocked {
				return
			}
		}
	}
}
