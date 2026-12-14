package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"proofreader/internal/models"
)

// PublishElectronicDraft owns the request transaction and replay record.
// publish creates the edition in the same transaction before the record is saved.
func (r *SearchRepository) PublishElectronicDraft(ctx context.Context, id, actorID, revision, compositionRevision int64,
	publish func(context.Context, pgx.Tx, int64, models.PublishEditionInput) (models.ElectronicPublication, error),
) (result models.ElectronicPublication, err error) {
	err = pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		draft, err := lockElectronicDraft(ctx, tx, id, actorID)
		if err != nil {
			return err
		}
		var publishedRevision, publishedCompositionRevision, versionID int64
		var workID, chapterID *int64
		err = tx.QueryRow(ctx, `SELECT p.revision,p.composition_revision,p.version_id,p.work_id,c.id
			FROM electronic_draft_publications p LEFT JOIN chapters c ON c.id=p.chapter_id AND c.work_id=p.work_id
			WHERE p.draft_id=$1`, id).Scan(&publishedRevision, &publishedCompositionRevision, &versionID, &workID, &chapterID)
		if err == nil {
			if publishedRevision != revision || publishedCompositionRevision != compositionRevision || workID == nil || chapterID == nil {
				return ErrCompositionConflict
			}
			result = models.ElectronicPublication{
				WorkID: *workID, ChapterID: *chapterID, CompositionID: draft.CompositionID, VersionID: versionID,
			}
			return nil
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		if draft.VersionID == 0 || draft.Revision != revision || draft.CompositionRevision != compositionRevision {
			return ErrCompositionConflict
		}
		result, err = publish(ctx, tx, actorID, draft.PublishEditionInput)
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `INSERT INTO electronic_draft_publications (draft_id,revision,composition_revision,version_id,work_id,chapter_id)
			VALUES ($1,$2,$3,$4,$5,$6)`, id, revision, compositionRevision, result.VersionID, result.WorkID, result.ChapterID)
		return err
	})
	return result, err
}

// CreateElectronicWorkTx locks the selected version and creates the work and
// its main story. The caller saves all section text before committing.
func CreateElectronicWorkTx(ctx context.Context, tx pgx.Tx, actorID int64, in models.PublishEditionInput) (models.ElectronicPublication, error) {
	out := models.ElectronicPublication{CompositionID: in.CompositionID, VersionID: in.VersionID}
	if err := lockElectronicVersion(ctx, tx, in); err != nil {
		return out, err
	}
	work := models.Work{Title: in.Title, Language: in.Language, Status: models.WorkStatusCompleted,
		OwnerID: actorID, Sources: &models.WorkSources{Text: in.Source}}
	if err := tx.QueryRow(ctx, `SELECT left(COALESCE(string_agg(p.name, ', ' ORDER BY a.position),''),255)
		FROM composition_authors a JOIN persons p ON p.id=a.person_id WHERE a.composition_id=$1`,
		in.CompositionID).Scan(&work.Author); err != nil {
		return out, err
	}
	cols, args := prepareWorkInsert(&work)
	if err := insertRowTx(ctx, tx, "works", 0, append(cols, "electronic"), append(args, true),
		&out.WorkID, &work.CreatedAt, &work.UpdatedAt); err != nil {
		return out, err
	}
	err := tx.QueryRow(ctx, `INSERT INTO chapters (work_id,title,type,order_number,start_page,end_page)
		VALUES ($1,$2,'story',1,1,$3) RETURNING id`, out.WorkID, in.Title, len(in.Sections)).Scan(&out.ChapterID)
	return out, err
}

// CreateElectronicSectionTx inserts an empty page. The caller fills it
// through the page edit path, which also writes the first history entry.
func CreateElectronicSectionTx(ctx context.Context, tx pgx.Tx, out models.ElectronicPublication, number int, title string) (*models.Page, error) {
	chapterID := out.ChapterID
	if title != "" {
		err := tx.QueryRow(ctx, `INSERT INTO chapters (work_id,parent_id,title,type,order_number,start_page,end_page)
			VALUES ($1,$2,$3,'chapter',$4,$4,$4) RETURNING id`,
			out.WorkID, out.ChapterID, title, number).Scan(&chapterID)
		if err != nil {
			return nil, err
		}
	}
	page := &models.Page{WorkID: out.WorkID, PageNumber: number, ChapterID: &chapterID, Status: models.PageStatusNotProofread}
	if err := createPage(ctx, tx, page); err != nil {
		return nil, err
	}
	return page, nil
}
