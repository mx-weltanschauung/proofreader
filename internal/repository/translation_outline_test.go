package repository

import (
	"context"
	"os"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func outlineExec(t *testing.T, pool *pgxpool.Pool, sql string, args ...any) {
	t.Helper()
	if _, err := pool.Exec(context.Background(), sql, args...); err != nil {
		t.Fatal(err)
	}
}

func seedOutline(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	outlineExec(t, pool, `
		INSERT INTO works (id,title,owner_id,language,file_path) VALUES (11,'Evening',1,'de',''),(22,'Рассказы',1,'ru','');
		INSERT INTO pages (work_id,page_number,preview_path)
		SELECT 11,n,'' FROM generate_series(7,10) n UNION ALL
		SELECT 22,n,'' FROM generate_series(14,19) n;
		INSERT INTO chapters (id,work_id,title,type,order_number,start_page,end_page,parent_id) VALUES
		(101,11,'Am Fluss','chapter',1,7,9,NULL), (102,11,'Другой рассказ','chapter',2,9,10,NULL),
		(201,22,'Раздел','chapter',1,14,19,NULL), (202,22,'Вечер у реки','chapter',1,15,18,201),
		(203,22,'Соседняя глава','chapter',2,18,19,201);
		INSERT INTO translations (id,source_work_id,target_work_id,language,title,published)
		VALUES (71,11,22,'ru','Река',true),(72,11,NULL,'en','River',true);
		INSERT INTO translation_alignments (translation_id,source_chapter_id,target_chapter_id) VALUES (71,101,202);
		INSERT INTO translation_alignments (translation_id,source_from,source_to,target_from,target_to)
		VALUES (71,7,7,15,16),(71,7,7,13,16);
		INSERT INTO translation_pages (translation_id,page_id,revision,content_markdown,source_markdown,reviewed,manual)
		SELECT 72,id,1,'Translation','Source',page_number<>8,false FROM pages
		WHERE work_id=11 AND page_number<=9;
		UPDATE chapters SET start_page=8 WHERE id=101;`)
}

func TestTranslationOutlineBatch(t *testing.T) {
	pool := testPool(t)
	seedOutline(t, pool)
	ctx := context.Background()
	r := NewTranslationRepository(pool)
	for _, staff := range []bool{false, true} {
		translations, err := r.List(ctx, 11, staff)
		if err != nil {
			t.Fatal(err)
		}
		data, err := r.OutlineData(ctx, translations, staff)
		if err != nil {
			t.Fatal(err)
		}
		pairs := data[71].Pairs
		if len(pairs) != 2 || pairs[0].Source.ChapterID != nil || *pairs[0].Target.To != 16 ||
			*pairs[1].Source.ChapterID != 101 || *pairs[1].Target.ChapterID != 202 ||
			*pairs[1].Source.From != 8 || pairs[1].SourceTitle != "Am Fluss" {
			t.Fatalf("unexpected pairs: %+v", pairs)
		}
		pages := data[72].Pages
		if !staff && (len(pages) != 2 || pages[0].Number != 7 || pages[1].Number != 9) ||
			staff && (len(pages) != 3 || pages[1].Number != 8 || pages[1].Reviewed) {
			t.Fatalf("staff=%v: unexpected pages: %+v", staff, pages)
		}
	}
}

type outlineTracer struct{ queries int }

func (t *outlineTracer) TraceQueryStart(ctx context.Context, _ *pgx.Conn, _ pgx.TraceQueryStartData) context.Context {
	t.queries++
	return ctx
}
func (*outlineTracer) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}

func TestTranslationOutlineQueries(t *testing.T) {
	pool := testPool(t)
	seedOutline(t, pool)
	ctx := context.Background()
	cfg, err := pgxpool.ParseConfig(os.Getenv(testDBEnv))
	if err != nil {
		t.Fatal(err)
	}
	tracer := &outlineTracer{}
	cfg.ConnConfig.Tracer = tracer
	traced, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer traced.Close()
	r := NewTranslationRepository(traced)

	for _, size := range []int{1, 500} {
		if size > 1 {
			outlineExec(t, pool, `
				INSERT INTO chapters (id,work_id,title,type,order_number,start_page,end_page)
				SELECT n,11,'Am Fluss','chapter',n,8,9 FROM generate_series(2001,2499) n;
				INSERT INTO translations (id,source_work_id,target_work_id,language,title,published)
				SELECT n,11,22,'ru','Река',true FROM generate_series(2001,2499) n;
				INSERT INTO translation_alignments (translation_id,source_chapter_id,target_chapter_id)
				SELECT n,n,202 FROM generate_series(2001,2499) n;`)
		}
		tracer.queries = 0
		translations, err := r.List(ctx, 11, false)
		if err != nil {
			t.Fatal(err)
		}
		data, err := r.OutlineData(ctx, translations, false)
		if err != nil {
			t.Fatal(err)
		}
		if len(data) != size+1 || tracer.queries != 3 {
			t.Fatalf("%d chapters: %d translations, %d queries", size, len(data), tracer.queries)
		}
	}
}
