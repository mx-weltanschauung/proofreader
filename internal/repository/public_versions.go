package repository

import (
	"context"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

// PublicVersionPublication — открытая публикация подтверждённой версии.
type PublicVersionPublication struct {
	CompositionID, VersionID, WorkID, ChapterID int64
	AuthorIDs                                   []int64
	CardTitle, Description, PublicationTitle    string
	VersionTitle, Language, Kind                string
	Electronic                                  bool
}

func (r *SearchRepository) ListPublicVersionPublications(ctx context.Context) ([]PublicVersionPublication, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT c.id,v.id,w.id,p.id,c.title,c.description,p.title,
			CASE WHEN NOT v.inherited_metadata THEN v.title ELSE '' END,v.language,v.kind,w.electronic,
			ARRAY(SELECT a.person_id FROM composition_authors a WHERE a.composition_id=c.id ORDER BY a.position)
		FROM composition_publications m JOIN chapters p ON p.id=m.chapter_id
		JOIN works w ON w.id=p.work_id JOIN compositions c ON c.id=m.composition_id
		JOIN composition_versions v ON v.id=m.version_id
		WHERE w.role='volume' AND (`+compositionPublicStateSQL+`) AND (`+compositionVisibleSQL+`)
		ORDER BY c.id, CASE v.kind WHEN 'original_language' THEN 0 WHEN 'author_revision' THEN 1 WHEN 'translation' THEN 2 ELSE 3 END,
			v.language COLLATE "C",v.position,v.id,w.id,p.start_page,p.id`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (PublicVersionPublication, error) {
		var p PublicVersionPublication
		err := row.Scan(&p.CompositionID, &p.VersionID, &p.WorkID, &p.ChapterID, &p.CardTitle, &p.Description,
			&p.PublicationTitle, &p.VersionTitle, &p.Language, &p.Kind, &p.Electronic, &p.AuthorIDs)
		return p, err
	})
}

type PublicCorpusTranslation struct {
	ID, SourceWorkID, TargetWorkID int64
	SourceTitle, Title             string
}

func (r *TranslationRepository) ListPublicCorpusTranslations(ctx context.Context) ([]PublicCorpusTranslation, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT tr.id,s.id,t.id,s.title,tr.title
		FROM translations tr JOIN works s ON s.id=tr.source_work_id
		JOIN works t ON t.id=tr.target_work_id
		WHERE tr.published AND s.role='volume' AND t.role='volume'
			AND work_closed_by(s.id)='' AND work_closed_by(t.id)=''
		ORDER BY tr.language,tr.title,tr.id`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (PublicCorpusTranslation, error) {
		var t PublicCorpusTranslation
		err := row.Scan(&t.ID, &t.SourceWorkID, &t.TargetWorkID, &t.SourceTitle, &t.Title)
		return t, err
	})
}

// CorpusAlignments проверяет принадлежность глав томам той же связи. Номера
// полос берутся из текущих глав или сохранённых диапазонов.
func (r *TranslationRepository) CorpusAlignments(ctx context.Context, id int64) ([]models.TranslationAlignment, error) {
	rows, err := r.pool.Query(ctx, translationOutlineRanges+`
		SELECT id,source_chapter_id,source_from,source_to,target_chapter_id,target_from,target_to
		FROM pairs ORDER BY source_from,target_from,id`, []int64{id})
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (models.TranslationAlignment, error) {
		var a models.TranslationAlignment
		err := row.Scan(&a.ID, &a.Source.ChapterID, &a.Source.From, &a.Source.To,
			&a.Target.ChapterID, &a.Target.From, &a.Target.To)
		return a, err
	})
}
