package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"proofreader/internal/models"
)

var ErrElectronicDraftNotFound = errors.New("electronic draft not found")

const electronicDraftColumns = `id, revision, composition_id, composition_revision, version_id,
	title, language, source, extent, sections`

func scanElectronicDraft(row rowScanner) (d models.ElectronicDraft, err error) {
	err = row.Scan(&d.ID, &d.Revision, &d.CompositionID, &d.CompositionRevision, &d.VersionID,
		&d.Title, &d.Language, &d.Source, &d.Extent, &d.Sections)
	if errors.Is(err, pgx.ErrNoRows) {
		err = ErrElectronicDraftNotFound
	}
	return d, err
}

func (r *SearchRepository) ListElectronicDrafts(ctx context.Context, compositionID, actorID int64) ([]models.ElectronicDraftSummary, error) {
	rows, err := r.pool.Query(ctx, `SELECT d.id,d.title,d.version_id FROM electronic_drafts d
		WHERE d.composition_id=$1 AND d.actor_id=$2
		  AND NOT EXISTS (SELECT 1 FROM electronic_draft_publications p WHERE p.draft_id=d.id)
		ORDER BY d.id DESC`, compositionID, actorID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[models.ElectronicDraftSummary])
}

func (r *SearchRepository) GetElectronicDraft(ctx context.Context, id, actorID int64) (models.ElectronicDraft, error) {
	return scanElectronicDraft(r.pool.QueryRow(ctx, `SELECT `+electronicDraftColumns+`
		FROM electronic_drafts WHERE id=$1 AND actor_id=$2`, id, actorID))
}

func lockElectronicDraft(ctx context.Context, tx pgx.Tx, id, actorID int64) (models.ElectronicDraft, error) {
	return scanElectronicDraft(tx.QueryRow(ctx, `SELECT `+electronicDraftColumns+`
		FROM electronic_drafts WHERE id=$1 AND actor_id=$2 FOR UPDATE`, id, actorID))
}

func lockElectronicVersion(ctx context.Context, tx pgx.Tx, in models.PublishEditionInput) error {
	if err := lockComposition(ctx, tx, in.CompositionID, in.CompositionRevision); err != nil {
		return err
	}
	var language string
	err := tx.QueryRow(ctx, `SELECT language FROM composition_versions
		WHERE composition_id=$1 AND id=$2`, in.CompositionID, in.VersionID).Scan(&language)
	if errors.Is(err, pgx.ErrNoRows) || err == nil && language != in.Language {
		return ErrCompositionInvalid
	}
	return err
}

func (r *SearchRepository) SaveElectronicDraft(ctx context.Context, actorID int64, d models.ElectronicDraft) (models.ElectronicDraft, error) {
	err := pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		if d.ID != 0 {
			old, err := lockElectronicDraft(ctx, tx, d.ID, actorID)
			if err != nil {
				return err
			}
			if old.Revision != d.Revision {
				return ErrCompositionConflict
			}
			d.CompositionID = old.CompositionID
			var published bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM electronic_draft_publications WHERE draft_id=$1)`,
				d.ID).Scan(&published); err != nil {
				return err
			}
			if published {
				return ErrCompositionConflict
			}
		}

		if err := lockElectronicVersion(ctx, tx, d.PublishEditionInput); err != nil {
			return err
		}
		if d.ID == 0 {
			return tx.QueryRow(ctx, `INSERT INTO electronic_drafts
				(actor_id, composition_id, composition_revision, version_id, title, language, source, extent, sections)
				VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id,revision`,
				actorID, d.CompositionID, d.CompositionRevision, d.VersionID, d.Title, d.Language, d.Source, d.Extent, d.Sections,
			).Scan(&d.ID, &d.Revision)
		}
		return tx.QueryRow(ctx, `UPDATE electronic_drafts
			SET revision=revision+1, composition_revision=$2, version_id=$3, title=$4, language=$5,
			    source=$6, extent=$7, sections=$8 WHERE id=$1 RETURNING revision`,
			d.ID, d.CompositionRevision, d.VersionID, d.Title, d.Language, d.Source, d.Extent, d.Sections,
		).Scan(&d.Revision)
	})
	return d, err
}
