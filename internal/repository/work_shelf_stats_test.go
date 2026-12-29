package repository

import (
	"context"
	"maps"
	"slices"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

// This is the original shelf calculation on source rows. It is independent of
// both the maintenance functions and the shared read query.
const originalWorkShelfStats = `
	WITH page_stats AS (
	    SELECT status, count(*) cnt FROM pages WHERE work_id=$1 GROUP BY status
	),
	top_level AS (
	    SELECT title, end_page - start_page + 1 AS pages, is_apparatus
	    FROM chapters WHERE work_id=$1 AND parent_id IS NULL
	),
	works_only AS (
	    SELECT title, pages FROM top_level WHERE NOT is_apparatus
	),
	works_volume AS (
	    SELECT sum(pages)::int AS total FROM works_only
	),
	ranked AS (
	    SELECT title, pages, row_number() OVER (ORDER BY pages DESC, title) AS rn
	    FROM works_only
	)
	SELECT coalesce((SELECT sum(cnt)::int FROM page_stats), 0),
	       coalesce((SELECT jsonb_object_agg(status,cnt) FROM page_stats), '{}'),
	       (SELECT count(*)::int FROM top_level),
	       coalesce((SELECT total FROM works_volume), 0),
	       coalesce((SELECT jsonb_agg(jsonb_build_object(
	           'title',r.title,'pages',r.pages,'share',r.pages::float8/v.total
	       ) ORDER BY r.rn) FROM ranked r CROSS JOIN works_volume v WHERE r.rn<=4 AND v.total>0), '[]')
`

func checkShelfStats(t *testing.T, db interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}, work int64) {
	t.Helper()
	ctx := t.Context()
	var matched bool
	err := db.QueryRow(ctx, `
		SELECT (expected.pages_total, expected.by_status, expected.chapters_total, expected.body_pages)
		    IS NOT DISTINCT FROM
		       (coalesce(actual.pages_total,0), coalesce(actual.by_status,'{}'), c.chapters_total, c.body_pages)
		FROM (`+originalWorkShelfStats+`) expected(pages_total, by_status, chapters_total, body_pages, top_chapters)
		CROSS JOIN (
		    SELECT sum(cnt)::int AS pages_total, jsonb_object_agg(status,cnt) AS by_status
		    FROM work_page_status_counts WHERE work_id=$1 AND cnt>0
		) actual
		LEFT JOIN work_chapter_stats c ON c.work_id=$1`, work).Scan(&matched)
	if err != nil || !matched {
		t.Fatalf("shelf stats for work %d: match=%v, error=%v", work, matched, err)
	}
}

func TestWorkShelfStatsFollowWrites(t *testing.T) {
	pool := testPool(t)
	ctx := t.Context()
	exec := func(statement string) {
		t.Helper()
		if _, err := pool.Exec(ctx, statement); err != nil {
			t.Fatal(err)
		}
	}
	exec(`
		INSERT INTO editions (id,title,slug) VALUES (10,'Первое','one'),(20,'Второе','two');
		INSERT INTO works (id,title,author,language,country,file_path,owner_id,edition_id,volume_number) VALUES
		    (11,'Том','','','','-',1,10,1),(21,'Пустой','','','','-',1,10,2),
		    (31,'Аппарат','','','','-',1,NULL,NULL);
		INSERT INTO pages (id,work_id,page_number,status)
		SELECT ordinality+100,11,ordinality,status
		FROM unnest(enum_range(NULL::page_status)) WITH ORDINALITY AS s(status,ordinality);
		INSERT INTO pages (id,work_id,page_number) VALUES (201,21,1),(301,31,1);
		INSERT INTO chapters (id,work_id,title,type,order_number,start_page,end_page,is_apparatus) VALUES
		    (110,11,'D','chapter',1,1,6,false),(111,11,'A','chapter',2,1,6,false),
		    (112,11,'B','chapter',3,2,6,false),(113,11,'C','chapter',4,3,6,false),
		    (114,11,'E','chapter',5,4,6,false),(115,11,'Примечания','chapter',6,1,99,true);
		INSERT INTO chapters (id,work_id,parent_id,title,type,order_number,start_page,end_page) VALUES
		    (116,11,110,'Подглава','chapter',7,1,99);
	`)
	check := func() {
		t.Helper()
		for _, work := range []int64{11, 21, 31} {
			checkShelfStats(t, pool, work)
		}
		repo := NewEditionRepository(pool)
		all, err := repo.ListAllWorkSummaries(ctx)
		if err != nil {
			t.Fatal(err)
		}
		checkSummaries := func(summaries []*models.VolumeSummary) {
			t.Helper()
			for _, got := range summaries {
				var want models.VolumeSummary
				var bodyPages int
				err := pool.QueryRow(ctx, originalWorkShelfStats, got.ID).Scan(
					&want.PagesTotal, &want.PagesByStatus, &want.ChaptersTotal, &bodyPages, &want.TopChapters,
				)
				if err != nil {
					t.Fatal(err)
				}
				if got.PagesTotal != want.PagesTotal || !maps.Equal(got.PagesByStatus, want.PagesByStatus) ||
					got.ChaptersTotal != want.ChaptersTotal || !slices.Equal(got.TopChapters, want.TopChapters) {
					t.Fatalf("work %d: summary %+v differs from original calculation %+v", got.ID, got, want)
				}
			}
		}
		if len(all) != 2 {
			t.Fatalf("shelf: got %d volumes, want 2", len(all))
		}
		checkSummaries(all)
		var total int
		for _, id := range []int64{10, 20} {
			list, err := repo.ListWorkSummaries(ctx, id)
			if err != nil {
				t.Fatal(err)
			}
			total += len(list)
			checkSummaries(list)
		}
		if total != 2 {
			t.Fatalf("editions: got %d volumes, want 2", total)
		}
	}
	check()
	for _, change := range []string{
		`UPDATE pages SET content_markdown='Изменённый текст';
		  UPDATE chapters SET order_number=9 WHERE id=116`,
		`UPDATE pages SET status='вычитана' WHERE id IN (101,201,301)`,
		`UPDATE chapters SET start_page=5 WHERE id=114;
		  UPDATE chapters SET title='Z' WHERE id=111`,
		`UPDATE chapters SET start_page=1, end_page=7 WHERE id=114`,
		`UPDATE chapters SET is_apparatus=true WHERE id=112`,
		`UPDATE chapters SET work_id=21 WHERE id=113;
		  UPDATE chapters SET parent_id=NULL WHERE id=116;
		  UPDATE works SET edition_id=20 WHERE id=21`,
		`UPDATE chapters SET end_page=start_page-1 WHERE id=113`,
		`DELETE FROM chapters WHERE id=113;
		  DELETE FROM page_keys WHERE id=201`,
	} {
		exec(change)
		check()
	}

	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, "DELETE FROM page_keys WHERE id=102; DELETE FROM chapters WHERE id=115"); err != nil {
		t.Fatal(err)
	}
	checkShelfStats(t, tx, 11)
	if err := tx.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	check()

	closed := NewClosedRepository(pool)
	actor := models.ClosureActor{}
	for _, change := range []func() error{
		func() error {
			_, err := closed.SetPageClosed(ctx, 11, 101, true, actor, "проверка сводок")
			return err
		},
		func() error {
			_, err := closed.SetChapterClosed(ctx, 110, true, actor, "проверка сводок")
			return err
		},
		func() error {
			exec(`UPDATE hidden_pages SET status='требует_внимания' WHERE id=101;
			      DELETE FROM page_keys WHERE id=106;
			      INSERT INTO pages (id,work_id,page_number) VALUES (300,11,6)`)
			return nil
		},
		func() error {
			_, err := closed.SetChapterClosed(ctx, 110, false, actor, "проверка сводок")
			return err
		},
		func() error {
			_, err := closed.SetPageClosed(ctx, 11, 101, false, actor, "проверка сводок")
			return err
		},
	} {
		if err := change(); err != nil {
			t.Fatal(err)
		}
		check()
	}

	exec(`UPDATE works SET parent_work_id=11, role='front_matter' WHERE id=31;
	      DELETE FROM works WHERE id=31; DELETE FROM works WHERE id=11`)
	exec(`TRUNCATE chapters CASCADE`)
	checkShelfStats(t, pool, 21)
	var drift int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM work_shelf_stats_mismatches()").Scan(&drift); err != nil || drift != 0 {
		t.Fatalf("after deleting and truncating: %d differences, %v", drift, err)
	}
}

func TestWorkShelfStatsConcurrentChanges(t *testing.T) {
	pool := testPool(t)
	ctx := t.Context()
	if _, err := pool.Exec(ctx, `
		INSERT INTO works (id,title,file_path,owner_id) VALUES (11,'Том','-',1);
		INSERT INTO pages (id,work_id,page_number,status) VALUES
		    (101,11,1,'не_вычитана'),(102,11,2,'вычитана');
		INSERT INTO chapters (id,work_id,title,type,order_number,start_page,end_page) VALUES
		    (110,11,'A','chapter',1,1,1),(111,11,'B','chapter',2,2,2)`); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ name, first, second string }{
		{"opposite page statuses",
			"UPDATE pages SET status='вычитана' WHERE id=101",
			"UPDATE pages SET status='не_вычитана' WHERE id=102"},
		{"two page statuses",
			"UPDATE pages SET status='требует_внимания' WHERE id=101",
			"UPDATE pages SET status='требует_внимания' WHERE id=102"},
		{"two chapter edits",
			"UPDATE chapters SET end_page=3 WHERE id=110",
			"UPDATE chapters SET title='C', start_page=1 WHERE id=111"},
		{"chapter edit and delete",
			"UPDATE chapters SET end_page=4 WHERE id=110",
			"DELETE FROM chapters WHERE id=111"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			first, err := pool.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = first.Rollback(ctx) }()
			second, err := pool.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = second.Rollback(ctx) }()

			if _, err := first.Exec(ctx, tc.first); err != nil {
				t.Fatal(err)
			}
			done := make(chan error, 1)
			go func() {
				_, err := second.Exec(ctx, tc.second)
				done <- err
			}()
			for {
				var blockers []uint32
				if err := pool.QueryRow(ctx, "SELECT pg_blocking_pids($1)", second.Conn().PgConn().PID()).Scan(&blockers); err != nil {
					cancel()
					t.Fatalf("waiting for the concurrent write to block: %v (second write: %v)", err, <-done)
				}
				if slices.Contains(blockers, first.Conn().PgConn().PID()) {
					break
				}
				select {
				case err := <-done:
					t.Fatalf("second write finished before the first transaction committed: %v", err)
				case <-time.After(5 * time.Millisecond):
				}
			}
			if err := first.Commit(ctx); err != nil {
				cancel()
				<-done
				t.Fatal(err)
			}
			if err := <-done; err != nil {
				t.Fatal(err)
			}
			if err := second.Commit(ctx); err != nil {
				t.Fatal(err)
			}
			checkShelfStats(t, pool, 11)
		})
	}
}
