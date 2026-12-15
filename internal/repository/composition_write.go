package repository

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"proofreader/internal/models"
)

var (
	ErrCompositionNotFound = errors.New("composition or source not found")
	ErrCompositionInvalid  = errors.New("invalid composition")
	ErrCompositionConflict = errors.New("composition or source has changed")
)

// В запросах участник — p, его том — w.
const compositionEligibleSQL = `NOT p.is_apparatus AND (
	(w.role = 'volume' AND p.type IN ('story','chapter'))
	OR (w.role = 'journal_issue' AND p.article_kind IS NOT NULL
		AND EXISTS (SELECT 1 FROM journal_issues ji WHERE ji.work_id = w.id)))`

func lockCompositionChapters(ctx context.Context, tx pgx.Tx, id int64, extra []int64) error {
	// Каскадное удаление тоже идёт от главы к карточке. Включаем прежних
	// участников, чтобы отвязка соблюдала тот же порядок блокировок.
	_, err := tx.Exec(ctx, `SELECT p.id FROM chapters p WHERE p.id = ANY($2)
		OR p.id IN (SELECT chapter_id FROM composition_publications WHERE composition_id=$1)
		ORDER BY p.id FOR UPDATE`, id, extra)
	return err
}

func lockComposition(ctx context.Context, tx pgx.Tx, id, revision int64) error {
	return checkCompositionRevision(tx.QueryRow(ctx, `SELECT revision FROM compositions WHERE id=$1 FOR UPDATE`, id), revision)
}

func checkCompositionRevision(row pgx.Row, revision int64) error {
	var current int64
	err := row.Scan(&current)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrCompositionNotFound
	}
	if err != nil {
		return err
	}
	if revision != current {
		return ErrCompositionConflict
	}
	return nil
}

func (r *SearchRepository) SaveComposition(ctx context.Context, id, actorID int64, in models.CompositionInput) (int64, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	savedID, err := r.SaveCompositionTx(ctx, tx, id, actorID, in)
	if err != nil {
		return 0, err
	}
	return savedID, tx.Commit(ctx)
}

// SaveCompositionTx применяет карточку вместе с изменениями вызывающей транзакции.
func (r *SearchRepository) SaveCompositionTx(ctx context.Context, tx pgx.Tx, id, actorID int64, in models.CompositionInput) (int64, error) {
	if err := in.Validate(id == 0); err != nil {
		return 0, fmt.Errorf("%w: %w", ErrCompositionInvalid, err)
	}
	chapterIDs := make([]int64, 0, len(in.Publications))
	for _, p := range in.Publications {
		chapterIDs = append(chapterIDs, p.ChapterID)
	}
	authorErr := lockPersonsForReference(ctx, tx, compositionPersonIDs(in))
	if authorErr != nil && !errors.Is(authorErr, ErrPersonNotFound) {
		return 0, authorErr
	}
	if err := lockCompositionChapters(ctx, tx, id, chapterIDs); err != nil {
		return 0, err
	}
	if id != 0 {
		// После слияния автора старая вкладка получит конфликт ревизии.
		if err := lockComposition(ctx, tx, id, in.Revision); err != nil {
			return 0, err
		}
	}
	if authorErr != nil {
		return 0, ErrCompositionNotFound
	}

	var err error
	if id == 0 {
		err = tx.QueryRow(ctx, `INSERT INTO compositions(title,date_text) VALUES ($1,$2) RETURNING id`, in.Title, in.DateText).Scan(&id)
	} else {
		_, err = tx.Exec(ctx, `UPDATE compositions SET title=$2,date_text=$3,revision=revision+1 WHERE id=$1`, id, in.Title, in.DateText)
	}
	if err != nil {
		return 0, err
	}

	versionIDs, err := prepareCompositionVersions(ctx, tx, id, in)
	if err != nil {
		return 0, err
	}

	sources, err := readCompositionSources(ctx, tx, chapterIDs)
	if err != nil {
		return 0, err
	}
	for _, member := range in.Publications {
		source, ok := sources[member.ChapterID]
		if !ok || source.workID != member.WorkID {
			return 0, ErrCompositionNotFound
		}
		if err := saveCompositionMember(ctx, tx, id, actorID, member, source, versionIDs[member.VersionKey]); err != nil {
			return 0, err
		}
	}
	if _, err := tx.Exec(ctx, `DELETE FROM composition_publications WHERE composition_id=$1 AND NOT (chapter_id=ANY($2))`, id, chapterIDs); err != nil {
		return 0, err
	}
	if in.Versions != nil {
		if err := finishCompositionVersions(ctx, tx, id, *in.Versions, versionIDs); err != nil {
			return 0, err
		}
	}

	if _, err := tx.Exec(ctx, `DELETE FROM composition_authors WHERE composition_id=$1`, id); err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO composition_authors(composition_id, position, person_id)
		SELECT $1, n, person_id FROM unnest($2::bigint[]) WITH ORDINALITY AS a(person_id,n)`, id, in.AuthorIDs); err != nil {
		return 0, err
	}
	return id, nil
}

type compositionSource struct {
	workID         int64
	snapshot       models.CompositionSnapshot
	open, eligible bool
}

// Проверяем весь состав в одном снимке, включая закрытие через том,
// издание, журнал и предков. Сами главы уже заблокированы для записи.
func readCompositionSources(ctx context.Context, tx pgx.Tx, chapterIDs []int64) (map[int64]compositionSource, error) {
	rows, err := tx.Query(ctx, `SELECT p.id,p.work_id,p.title,p.start_page,p.end_page,(`+publicationOpenSQL+`),(`+compositionEligibleSQL+`)
		FROM chapters p JOIN works w ON w.id=p.work_id WHERE p.id=ANY($1)`, chapterIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	sources := make(map[int64]compositionSource, len(chapterIDs))
	for rows.Next() {
		var id int64
		var source compositionSource
		if err := rows.Scan(&id, &source.workID, &source.snapshot.Title, &source.snapshot.StartPage,
			&source.snapshot.EndPage, &source.open, &source.eligible); err != nil {
			return nil, err
		}
		sources[id] = source
	}
	return sources, rows.Err()
}

func saveCompositionMember(ctx context.Context, tx pgx.Tx, id, actorID int64, in models.CompositionMemberInput, source compositionSource, desiredVersion int64) error {
	var compositionID, versionID int64
	var old models.CompositionMemberInput
	err := tx.QueryRow(ctx, `SELECT composition_id,version_id,language,kind,extent,translator,evidence,checked_title,checked_start,checked_end
		FROM composition_publications WHERE chapter_id=$1`, in.ChapterID).Scan(&compositionID, &versionID, &old.Language, &old.Kind, &old.Extent,
		&old.Translator, &old.Evidence, &old.Checked.Title, &old.Checked.StartPage, &old.Checked.EndPage)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	if compositionID != 0 && compositionID != id {
		return ErrCompositionConflict
	}
	if !in.Confirm {
		sameVersion := desiredVersion == 0 || desiredVersion == versionID
		if compositionID != id || !sameVersion || in.Extent != old.Extent || in.Translator != old.Translator ||
			in.Evidence != old.Evidence || in.Checked != old.Checked {
			return fmt.Errorf("%w: подтвердите сверку каждой изменённой публикации", ErrCompositionInvalid)
		}
		if in.Language == old.Language && in.Kind == old.Kind {
			return nil
		}
		if desiredVersion == 0 {
			return fmt.Errorf("%w: подтвердите сверку каждой изменённой публикации", ErrCompositionInvalid)
		}
		// В полной форме вид и язык меняются на уровне версии. Снимок
		// и отметка сверки публикации остаются прежними.
		_, err := tx.Exec(ctx, `UPDATE composition_publications SET language=$2,kind=$3 WHERE chapter_id=$1`,
			in.ChapterID, in.Language, in.Kind)
		return err
	}

	if source.snapshot != in.Checked || !source.open || !source.eligible {
		return ErrCompositionConflict
	}

	err = nil
	if desiredVersion != 0 {
		versionID = desiredVersion
	} else if versionID == 0 {
		versionID, err = insertLegacyCompositionVersion(ctx, tx, id, in)
	} else {
		err = updateLegacyCompositionVersion(ctx, tx, versionID, in, old)
	}
	if err != nil {
		return err
	}

	tag, err := tx.Exec(ctx, `INSERT INTO composition_publications(chapter_id,composition_id,language,kind,extent,
		translator,evidence,confirmed_by,checked_work_id,checked_title,checked_start,checked_end,version_id)
		VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
		ON CONFLICT (chapter_id) DO UPDATE SET version_id=excluded.version_id,language=excluded.language,kind=excluded.kind,extent=excluded.extent,
		translator=excluded.translator,evidence=excluded.evidence,confirmed_by=excluded.confirmed_by,
		confirmed_at=now(),checked_work_id=excluded.checked_work_id,checked_title=excluded.checked_title,
		checked_start=excluded.checked_start,checked_end=excluded.checked_end
		WHERE composition_publications.composition_id=excluded.composition_id`,
		in.ChapterID, id, in.Language, in.Kind, in.Extent, in.Translator, in.Evidence, actorID, in.WorkID,
		in.Checked.Title, in.Checked.StartPage, in.Checked.EndPage, versionID)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrCompositionConflict
	}
	return err
}

func (r *SearchRepository) DeleteComposition(ctx context.Context, id, revision int64) error {
	if id < 1 || revision < 1 {
		return ErrCompositionInvalid
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := lockCompositionChapters(ctx, tx, id, nil); err != nil {
		return err
	}
	if err := lockComposition(ctx, tx, id, revision); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM compositions WHERE id=$1`, id); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func mergeCompositionPeople(ctx context.Context, tx pgx.Tx, intoID, fromID int64) error {
	rows, err := tx.Query(ctx, `SELECT c.id FROM compositions c WHERE
		EXISTS (SELECT 1 FROM composition_authors a WHERE a.composition_id=c.id AND a.person_id=$1)
		OR EXISTS (SELECT 1 FROM composition_versions v JOIN composition_version_contributors cr ON cr.version_id=v.id
			WHERE v.composition_id=c.id AND cr.person_id=$1)
		ORDER BY c.id FOR UPDATE OF c`, fromID)
	if err != nil {
		return err
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return err
	}
	for _, id := range ids {
		var removed *int
		err := tx.QueryRow(ctx, `SELECT max(position) FROM composition_authors
			WHERE composition_id=$1 AND person_id IN ($2,$3) HAVING count(*)=2`,
			id, fromID, intoID).Scan(&removed)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		if removed != nil {
			if _, err := tx.Exec(ctx, `DELETE FROM composition_authors WHERE composition_id=$1 AND position=$2`, id, *removed); err != nil {
				return err
			}
			// Сначала переносим позиции выше текущего диапазона, чтобы
			// уникальность не зависела от порядка обновления строк.
			var last int
			if err := tx.QueryRow(ctx, `SELECT max(position) FROM composition_authors WHERE composition_id=$1`, id).Scan(&last); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `UPDATE composition_authors SET position=position+$3
				WHERE composition_id=$1 AND position>$2`, id, *removed, last); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `UPDATE composition_authors SET position=position-$2-1
				WHERE composition_id=$1 AND position>$2`, id, last); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE composition_authors SET person_id=$3 WHERE composition_id=$1 AND person_id=$2`, id, fromID, intoID); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE composition_version_contributors cr SET person_id=$3
			FROM composition_versions v WHERE v.composition_id=$1 AND cr.version_id=v.id AND cr.person_id=$2`,
			id, fromID, intoID); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `DELETE FROM composition_version_contributors cr USING composition_versions v
			WHERE v.composition_id=$1 AND cr.version_id=v.id AND cr.person_id=$2 AND EXISTS (
				SELECT 1 FROM composition_version_contributors earlier WHERE earlier.version_id=cr.version_id
				AND earlier.position<cr.position AND (earlier.person_id,earlier.role,earlier.printed)=(cr.person_id,cr.role,cr.printed))`,
			id, intoID); err != nil {
			return err
		}

		if _, err := tx.Exec(ctx, `UPDATE compositions SET revision=revision+1 WHERE id=$1`, id); err != nil {
			return err
		}
	}
	return nil
}

// LinkElectronicPublicationTx adds a confirmed member without replacing the
// existing versions, authors or publications. The caller holds the card lock.
func LinkElectronicPublicationTx(ctx context.Context, tx pgx.Tx, actorID int64, in models.PublishEditionInput, out models.ElectronicPublication) error {
	var kind string
	if err := tx.QueryRow(ctx, `SELECT kind FROM composition_versions WHERE composition_id=$1 AND id=$2`,
		in.CompositionID, in.VersionID).Scan(&kind); err != nil {
		return err
	}
	sources, err := readCompositionSources(ctx, tx, []int64{out.ChapterID})
	if err != nil {
		return err
	}
	source, ok := sources[out.ChapterID]
	if !ok || source.workID != out.WorkID {
		return ErrCompositionNotFound
	}
	member := models.CompositionMemberInput{
		ChapterID: out.ChapterID, WorkID: out.WorkID, Checked: source.snapshot, Confirm: true, Evidence: in.Source,
		CompositionDescription: models.CompositionDescription{
			Language: in.Language, Extent: in.Extent, Kind: models.CompositionPublicationKind(kind),
		},
	}
	if err := saveCompositionMember(ctx, tx, in.CompositionID, actorID, member, source, in.VersionID); err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `UPDATE compositions SET revision=revision+1 WHERE id=$1`, in.CompositionID)
	return err
}
