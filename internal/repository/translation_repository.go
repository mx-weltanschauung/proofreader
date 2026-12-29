package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"proofreader/internal/models"
)

var ErrTranslationConflict = errors.New("translation or source revision changed")

type TranslationRepository struct {
	pool *pgxpool.Pool
}

func NewTranslationRepository(pool *pgxpool.Pool) *TranslationRepository {
	return &TranslationRepository{pool: pool}
}

const translationColumns = "id, source_work_id, target_work_id, language, title, translator, credit, published"

func scanTranslation(row pgx.Row) (models.Translation, error) {
	var t models.Translation
	err := row.Scan(&t.ID, &t.SourceWorkID, &t.TargetWorkID, &t.Language, &t.Title, &t.Translator, &t.Credit, &t.Published)
	return t, err
}

func (r *TranslationRepository) List(ctx context.Context, workID int64, staff bool) ([]models.Translation, error) {
	rows, err := r.pool.Query(ctx, `SELECT `+translationColumns+` FROM translations
		WHERE (source_work_id = $1 OR target_work_id = $1)
		AND ($2 OR (published AND work_closed_by(source_work_id) = ''
			AND (target_work_id IS NULL OR work_closed_by(target_work_id) = '')))
		ORDER BY language, title, id`, workID, staff)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (models.Translation, error) { return scanTranslation(row) })
}

func (r *TranslationRepository) Get(ctx context.Context, workID, id int64, staff bool) (models.Translation, error) {
	return scanTranslation(r.pool.QueryRow(ctx, `SELECT `+translationColumns+` FROM translations
		WHERE id = $1 AND source_work_id = $2 AND ($3 OR (published AND work_closed_by(source_work_id) = ''
			AND (target_work_id IS NULL OR work_closed_by(target_work_id) = '')))`, id, workID, staff))
}

func (r *TranslationRepository) Create(ctx context.Context, t *models.Translation) error {
	return r.pool.QueryRow(ctx, `INSERT INTO translations (source_work_id, target_work_id, language, title, translator, credit)
		VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, t.SourceWorkID, t.TargetWorkID, t.Language, t.Title, t.Translator, t.Credit).Scan(&t.ID)
}

func (r *TranslationRepository) Update(ctx context.Context, t models.Translation) error {
	tag, err := r.pool.Exec(ctx, `UPDATE translations SET title = $3, translator = $4, credit = $5, published = $6
		WHERE id = $1 AND source_work_id = $2`, t.ID, t.SourceWorkID, t.Title, t.Translator, t.Credit, t.Published)
	if err == nil && tag.RowsAffected() == 0 {
		return pgx.ErrNoRows
	}
	return err
}

func (r *TranslationRepository) Alignments(ctx context.Context, id int64) ([]models.TranslationAlignment, error) {
	rows, err := r.pool.Query(ctx, `SELECT a.id, a.source_chapter_id,
		`+alignmentSourceFrom+`, `+alignmentSourceTo+`,
		a.target_chapter_id, `+alignmentTargetFrom+`, `+alignmentTargetTo+`
		FROM translation_alignments a
		LEFT JOIN chapters s ON s.id = a.source_chapter_id
		LEFT JOIN chapters t ON t.id = a.target_chapter_id
		WHERE a.translation_id = $1 ORDER BY 3, 5 NULLS LAST, 6, a.id`, id)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (models.TranslationAlignment, error) {
		var a models.TranslationAlignment
		err := row.Scan(&a.ID, &a.Source.ChapterID, &a.Source.From, &a.Source.To, &a.Target.ChapterID, &a.Target.From, &a.Target.To)
		return a, err
	})
}

func (r *TranslationRepository) AddAlignment(ctx context.Context, id int64, a models.TranslationAlignment) error {
	_, err := r.pool.Exec(ctx, `INSERT INTO translation_alignments
		(translation_id, source_chapter_id, source_from, source_to, target_chapter_id, target_from, target_to)
		VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
		id, a.Source.ChapterID, a.Source.From, a.Source.To, a.Target.ChapterID, a.Target.From, a.Target.To)
	return err
}

func (r *TranslationRepository) DeleteAlignment(ctx context.Context, id, alignmentID int64) error {
	tag, err := r.pool.Exec(ctx, `DELETE FROM translation_alignments WHERE translation_id = $1 AND id = $2`, id, alignmentID)
	if err == nil && tag.RowsAffected() == 0 {
		return pgx.ErrNoRows
	}
	return err
}

func (r *TranslationRepository) PageNumbers(ctx context.Context, id int64, staff bool) ([]models.TranslationPageInfo, error) {
	rows, err := r.pool.Query(ctx, `SELECT p.page_number, tp.reviewed,
		$2 AND tp.source_markdown IS DISTINCT FROM p.content_markdown, $2 AND tp.manual
		FROM translation_pages tp JOIN all_pages p ON p.id = tp.page_id
		WHERE tp.translation_id = $1 AND `+translationPageVisibleSQL+` ORDER BY p.page_number`, id, staff)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (models.TranslationPageInfo, error) {
		var p models.TranslationPageInfo
		err := row.Scan(&p.Number, &p.Reviewed, &p.Stale, &p.Manual)
		return p, err
	})
}

const translationPageColumns = "revision, content_markdown, source_markdown, reviewed, manual"

func (r *TranslationRepository) Page(ctx context.Context, id, pageID int64) (models.TranslationPage, error) {
	var p models.TranslationPage
	err := r.pool.QueryRow(ctx, `SELECT `+translationPageColumns+` FROM translation_pages
		WHERE translation_id = $1 AND page_id = $2`, id, pageID).Scan(&p.Revision, &p.Markdown, &p.Source, &p.Reviewed, &p.Manual)
	return p, err
}

// SavePage records the new text and the revision together. Check the source
// under its row lock, and serialize competing writes to a translation page
// (including its initial insert) under the parent translation's lock.
func (r *TranslationRepository) SavePage(ctx context.Context, t models.Translation, pageID, editorID int64,
	expectedSource string, p models.TranslationPage,
) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var address int64
	if err := tx.QueryRow(ctx, `SELECT id FROM page_keys WHERE id = $1 AND work_id = $2 FOR SHARE`,
		pageID, t.SourceWorkID).Scan(&address); err != nil {
		return err
	}
	var source string
	err = tx.QueryRow(ctx, `SELECT COALESCE(content_markdown, '') FROM all_pages WHERE id = $1`, address).Scan(&source)
	if err != nil {
		return err
	}
	if source != expectedSource {
		return ErrTranslationConflict
	}
	var id int64
	if err := tx.QueryRow(ctx, `SELECT id FROM translations
		WHERE id = $1 AND source_work_id = $2 AND target_work_id IS NULL FOR UPDATE`, t.ID, t.SourceWorkID).Scan(&id); err != nil {
		return err
	}
	var revision int
	err = tx.QueryRow(ctx, `SELECT revision FROM translation_pages
		WHERE translation_id = $1 AND page_id = $2`, id, pageID).Scan(&revision)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	if revision != p.Revision {
		return ErrTranslationConflict
	}
	_, err = tx.Exec(ctx, `INSERT INTO translation_pages (translation_id, page_id, `+translationPageColumns+`)
		VALUES ($1,$2,$3,$4,$5,$6,true)
		ON CONFLICT (translation_id, page_id) DO UPDATE SET revision = EXCLUDED.revision,
		content_markdown = EXCLUDED.content_markdown, source_markdown = EXCLUDED.source_markdown,
		reviewed = EXCLUDED.reviewed, manual = EXCLUDED.manual`, id, pageID, revision+1, p.Markdown,
		p.Source, p.Reviewed)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `INSERT INTO translation_page_versions
		(translation_id, page_id, `+translationPageColumns+`, edited_by)
		VALUES ($1,$2,$3,$4,$5,$6,true,$7)`, id, pageID, revision+1, p.Markdown, p.Source, p.Reviewed, editorID)
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (r *TranslationRepository) Versions(ctx context.Context, id, pageID int64) ([]models.TranslationVersion, error) {
	rows, err := r.pool.Query(ctx, `SELECT v.revision, v.content_markdown, v.source_markdown, v.reviewed, v.manual,
		COALESCE(NULLIF(u.nickname, ''), v.edited_by::text, ''), v.edited_at
		FROM translation_page_versions v LEFT JOIN users u ON u.id = v.edited_by
		WHERE v.translation_id = $1 AND v.page_id = $2 ORDER BY v.revision DESC`, id, pageID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (models.TranslationVersion, error) {
		var v models.TranslationVersion
		err := row.Scan(&v.Revision, &v.Markdown, &v.Source, &v.Reviewed, &v.Manual, &v.Editor, &v.EditedAt)
		return v, err
	})
}

func (r *TranslationRepository) ChapterTitles(ctx context.Context, id int64) ([]models.TranslationChapterTitle, error) {
	rows, err := r.pool.Query(ctx, `SELECT chapter_id, source_title, title FROM translation_chapter_titles
		WHERE translation_id = $1`, id)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (models.TranslationChapterTitle, error) {
		var title models.TranslationChapterTitle
		err := row.Scan(&title.ID, &title.Source, &title.Title)
		return title, err
	})
}

func (r *TranslationRepository) SaveTitle(ctx context.Context, t models.Translation, title models.TranslationChapterTitle) error {
	tag, err := r.pool.Exec(ctx, `INSERT INTO translation_chapter_titles (translation_id, chapter_id, source_title, title, manual)
		SELECT $1, id, title, $4, true FROM chapters WHERE id = $2 AND work_id = $3 AND title = $5
		ON CONFLICT (translation_id, chapter_id) DO UPDATE SET title = EXCLUDED.title,
		source_title = EXCLUDED.source_title, manual = EXCLUDED.manual`,
		t.ID, title.ID, t.SourceWorkID, title.Title, title.Source)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrTranslationConflict
	}
	return err
}

const (
	alignmentSourceFrom       = `COALESCE(s.start_page, a.source_from)`
	alignmentSourceTo         = `COALESCE(s.end_page, a.source_to)`
	alignmentTargetFrom       = `COALESCE(t.start_page, a.target_from)`
	alignmentTargetTo         = `COALESCE(t.end_page, a.target_to)`
	translationPageVisibleSQL = `($2 OR (tp.reviewed AND NOT p.hidden))`
)
