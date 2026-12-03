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

type manualClaimTrace struct {
	lookedUpCandidate bool
}

func (tr *manualClaimTrace) TraceQueryStart(ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryStartData) context.Context {
	if strings.Contains(data.SQL, "p.preview_path") {
		tr.lookedUpCandidate = true
	}
	return ctx
}

func (*manualClaimTrace) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}
