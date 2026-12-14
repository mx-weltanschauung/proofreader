package repository

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"
	"proofreader/internal/models"
)

func compositionPersonIDs(in models.CompositionInput) []int64 {
	people := make(map[int64]bool)
	for _, id := range in.AuthorIDs {
		people[id] = true
	}
	if in.Versions != nil {
		for _, v := range *in.Versions {
			for _, c := range v.Contributors {
				if c.PersonID != nil {
					people[*c.PersonID] = true
				}
			}
		}
	}
	ids := make([]int64, 0, len(people))
	for id := range people {
		ids = append(ids, id)
	}
	return ids
}

func validateCompositionSources(versions []models.CompositionVersionInput, publications []models.CompositionMemberInput) error {
	byKey := make(map[string]models.CompositionVersionInput, len(versions))
	byChapter := make(map[int64]string, len(publications))
	for _, v := range versions {
		byKey[v.Key] = v
	}
	for _, p := range publications {
		byChapter[p.ChapterID] = p.VersionKey
	}
	active, done := make(map[string]bool), make(map[string]bool)
	var visit func(string) error
	visit = func(key string) error {
		if active[key] {
			return fmt.Errorf("%w: источники версий образуют цикл", ErrCompositionInvalid)
		}
		if done[key] {
			return nil
		}
		active[key] = true
		for _, source := range byKey[key].Sources {
			if source.VersionKey == "" {
				continue
			}
			if _, ok := byKey[source.VersionKey]; !ok || source.ChapterID != nil && byChapter[*source.ChapterID] != source.VersionKey {
				return fmt.Errorf("%w: источник должен входить в указанную версию этой карточки", ErrCompositionInvalid)
			}
			if err := visit(source.VersionKey); err != nil {
				return err
			}
		}
		delete(active, key)
		done[key] = true
		return nil
	}
	for _, v := range versions {
		if err := visit(v.Key); err != nil {
			return err
		}
	}
	return nil
}

func prepareCompositionVersions(ctx context.Context, tx pgx.Tx, id int64, in models.CompositionInput) (map[string]int64, error) {
	if in.Versions == nil {
		// Старый запрос должен сохранить точные ссылки на главы.
		chapters := make([]int64, 0, len(in.Publications))
		for _, p := range in.Publications {
			chapters = append(chapters, p.ChapterID)
		}
		var losesSource bool
		err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM composition_version_sources
			WHERE composition_id=$1 AND NOT (chapter_id=ANY($2)))`, id, chapters).Scan(&losesSource)
		if losesSource {
			return nil, ErrCompositionConflict
		}
		return nil, err
	}
	versions := *in.Versions
	if err := validateCompositionSources(versions, in.Publications); err != nil {
		return nil, err
	}
	// Проверяем ID в составе до INSERT: новый ID из последовательности
	// не может задним числом подтвердить принадлежность переданного ID.
	var existing []int64
	for _, v := range versions {
		if v.ID != 0 {
			existing = append(existing, v.ID)
		}
	}
	if len(existing) > 0 {
		var count int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM composition_versions WHERE composition_id=$1 AND id=ANY($2)`,
			id, existing).Scan(&count); err != nil {
			return nil, err
		}
		if count != len(existing) {
			return nil, fmt.Errorf("%w: версия принадлежит другой карточке или была удалена", ErrCompositionInvalid)
		}
	}

	b := in.Bibliography
	if _, err := tx.Exec(ctx, `UPDATE compositions SET state=$2,written_date=$3,first_published_date=$4,
		original_language=$5,original_title=$6,reference=$7,description=$8 WHERE id=$1`,
		id, b.State, b.WrittenDate, b.FirstPublishedDate, b.OriginalLanguage, b.OriginalTitle, b.Reference, b.Description); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM composition_titles WHERE composition_id=$1`, id); err != nil {
		return nil, err
	}
	for i, t := range b.Titles {
		if _, err := tx.Exec(ctx, `INSERT INTO composition_titles(composition_id,position,language,title)
			VALUES ($1,$2,$3,$4)`, id, i+1, t.Language, t.Title); err != nil {
			return nil, err
		}
	}
	// Снимаем прежние ссылки до переноса публикаций. Итоговый граф уже проверен.
	if _, err := tx.Exec(ctx, `DELETE FROM composition_version_sources WHERE composition_id=$1`, id); err != nil {
		return nil, err
	}
	keys := make(map[string]int64, len(versions))
	for i, v := range versions {
		versionID := v.ID
		if versionID == 0 {
			if err := tx.QueryRow(ctx, `INSERT INTO composition_versions(composition_id,position,title,language,kind,edition_label,in_house)
				VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
				id, i+1, v.Title, v.Language, v.Kind, v.EditionLabel, v.InHouse).Scan(&versionID); err != nil {
				return nil, err
			}
		} else {
			if _, err := tx.Exec(ctx, `UPDATE composition_versions SET position=$3,title=$4,language=$5,kind=$6,edition_label=$7,in_house=$8,
				inherited_metadata=inherited_metadata AND NOT $9,
				inherited_chapter_id=CASE WHEN $9 THEN NULL ELSE inherited_chapter_id END
				WHERE composition_id=$1 AND id=$2`, id, versionID, i+1, v.Title, v.Language, v.Kind, v.EditionLabel, v.InHouse, v.ConfirmMetadata); err != nil {
				return nil, err
			}
		}
		keys[v.Key] = versionID
		if err := saveCompositionContributors(ctx, tx, versionID, v.Contributors); err != nil {
			return nil, err
		}
	}
	return keys, nil
}

func saveCompositionContributors(ctx context.Context, tx pgx.Tx, id int64, contributors []models.CompositionVersionContributor) error {
	if _, err := tx.Exec(ctx, `DELETE FROM composition_version_contributors WHERE version_id=$1`, id); err != nil {
		return err
	}
	for i, c := range contributors {
		if _, err := tx.Exec(ctx, `INSERT INTO composition_version_contributors(version_id,position,role,printed,person_id)
			VALUES ($1,$2,$3,$4,$5)`, id, i+1, c.Role, c.Printed, c.PersonID); err != nil {
			return err
		}
	}
	return nil
}

func finishCompositionVersions(ctx context.Context, tx pgx.Tx, id int64, versions []models.CompositionVersionInput, keys map[string]int64) error {
	ids := make([]int64, 0, len(keys))
	var batch pgx.Batch
	for _, v := range versions {
		versionID := keys[v.Key]
		ids = append(ids, versionID)
		for i, s := range v.Sources {
			batch.Queue(`INSERT INTO composition_version_sources(composition_id,version_id,position,source_version_id,chapter_id,citation,exact_chapter)
				VALUES ($1,$2,$3,NULLIF($4::bigint,0),$5,$6,$7)`, id, versionID, i+1, keys[s.VersionKey], s.ChapterID, s.Citation,
				s.ChapterID != nil || s.ChapterMissing)
		}
	}
	batch.Queue(`DELETE FROM composition_versions WHERE composition_id=$1 AND NOT (id=ANY($2))`, id, ids)
	return tx.SendBatch(ctx, &batch).Close()
}

func insertLegacyCompositionVersion(ctx context.Context, tx pgx.Tx, id int64, in models.CompositionMemberInput) (int64, error) {
	var versionID int64
	err := tx.QueryRow(ctx, `INSERT INTO composition_versions
		(composition_id,position,title,language,kind,inherited_metadata,inherited_chapter_id)
		SELECT $1,coalesce(max(position),0)+1,$2,$3,$4,true,$5
		FROM composition_versions WHERE composition_id=$1 RETURNING id`,
		id, in.Checked.Title, in.Language, in.Kind, in.ChapterID).Scan(&versionID)
	if err != nil || in.Translator == "" {
		return versionID, err
	}
	err = saveCompositionContributors(ctx, tx, versionID, []models.CompositionVersionContributor{{Role: "translator", Printed: in.Translator}})
	return versionID, err
}

func updateLegacyCompositionVersion(ctx context.Context, tx pgx.Tx, id int64, in, old models.CompositionMemberInput) error {
	changedDescription := in.Language != old.Language || in.Kind != old.Kind
	if !changedDescription && in.Checked.Title == old.Checked.Title {
		return nil
	}
	// Заглавие, которое всё ещё совпадает со снимком старой главы,
	// следует за повторной сверкой. Самостоятельное заглавие сохраняем.
	updated, err := tx.Exec(ctx, `UPDATE composition_versions v SET language=$2,
		kind=CASE WHEN $3 THEN $4 ELSE v.kind END,
		title=CASE WHEN v.title=$6 THEN $7 ELSE v.title END
		WHERE v.id=$1 AND v.inherited_metadata AND v.inherited_chapter_id=$5
		AND (NOT $8 OR NOT EXISTS (SELECT 1 FROM composition_publications WHERE version_id=v.id AND chapter_id<>$5))`,
		id, in.Language, in.Kind != old.Kind, in.Kind, in.ChapterID, old.Checked.Title, in.Checked.Title, changedDescription)
	if err == nil && changedDescription && updated.RowsAffected() == 0 {
		return ErrCompositionConflict
	}
	return err
}
