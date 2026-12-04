package repository

import (
	"context"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Диагностика боевого показала дорогую проверку доступности сканов
// на всём корпусе даже при пустом отборе. Пока кандидатов нет, запрос
// к представлению полос со сканами не должен доходить до планировщика.
func TestManualClaimEmptySkipsCandidateLookup(t *testing.T) {
	config := testPool(t).Config()
	trace := &manualClaimTrace{}
	config.ConnConfig.Tracer = trace
	ctx := context.Background()
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	repo := NewManualProofreadingRepository(pool)
	id, err := repo.Claim(ctx, 1, nil, func(_ context.Context, path string) error {
		t.Fatalf("пустой отбор запросил скан %q", path)
		return nil
	})
	if err != nil || id != 0 {
		t.Fatalf("пустая выдача: id=%d, err=%v", id, err)
	}
	if trace.lookedUpCandidate {
		t.Fatal("пустая выдача отправила в PostgreSQL запрос доступности кандидатов")
	}
}

func TestManualClaimOnlyLocksEligibleChapterStarters(t *testing.T) {
	ctx := context.Background()
	base := testPool(t)
	if _, err := base.Exec(ctx, `INSERT INTO works (id,title,file_path,owner_id) VALUES (10,'Испытательный том','',1);
		INSERT INTO chapters (id,work_id,title,type,order_number,start_page,end_page)
		VALUES (11,10,'Глава','chapter',1,1,101);
		INSERT INTO manual_proofreading_chapter_starters VALUES (11);
		INSERT INTO pages (work_id,page_number,preview_path,content_markdown,status)
		SELECT 10, n, 'scan.png', 'Текст', (CASE WHEN n = 101 THEN 'не_вычитана' ELSE 'вычитана' END)::page_status
		FROM generate_series(1,101) AS n`); err != nil {
		t.Fatal(err)
	}
	config := base.Config()
	trace := &manualClaimTrace{}
	config.ConnConfig.Tracer = trace
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	repo := NewManualProofreadingRepository(pool)
	id, err := repo.Claim(ctx, 1, nil, func(_ context.Context, _ string) error { return nil })
	if err != nil || id == 0 {
		t.Fatalf("выдача: id=%d, err=%v", id, err)
	}
	if trace.pageLockQueries != 1 {
		t.Fatalf("запросов блокировки полос: %d, нужен один", trace.pageLockQueries)
	}
}

type manualClaimTrace struct {
	lookedUpCandidate bool
	pageLockQueries   int
}

func (tr *manualClaimTrace) TraceQueryStart(ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryStartData) context.Context {
	if strings.Contains(data.SQL, "p.preview_path") {
		tr.lookedUpCandidate = true
	}
	if strings.Contains(data.SQL, "FOR NO KEY UPDATE SKIP LOCKED") {
		tr.pageLockQueries++
	}
	return ctx
}

func (*manualClaimTrace) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}
