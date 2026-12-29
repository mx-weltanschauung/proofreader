package repository

import (
	"context"

	"proofreader/internal/models"
)

type OutlineWork struct {
	Title, Language, NumberingStyle string
	PageOffset                      int
}

type OutlineMember struct {
	ID                     int64
	Language, Kind, Extent string
}

type OutlinePair struct {
	models.TranslationAlignment
	SourceTitle, TargetTitle   string
	SourceMember, TargetMember OutlineMember
}

type OutlineData struct {
	Source, Target OutlineWork
	Pairs          []OutlinePair
	Pages          []models.TranslationPageInfo
}

const translationOutlineRanges = `
	WITH selected AS (
		SELECT * FROM translations WHERE id = ANY($1::bigint[])
	), pairs AS (
		SELECT a.translation_id, a.id, s.id AS source_chapter_id, t.id AS target_chapter_id,
			` + alignmentSourceFrom + ` AS source_from, ` + alignmentSourceTo + ` AS source_to,
			` + alignmentTargetFrom + ` AS target_from, ` + alignmentTargetTo + ` AS target_to,
			s.title AS source_title, t.title AS target_title
		FROM translation_alignments a JOIN selected tr ON tr.id = a.translation_id
		LEFT JOIN chapters s ON s.id = a.source_chapter_id AND s.work_id = tr.source_work_id
		LEFT JOIN chapters t ON t.id = a.target_chapter_id AND t.work_id = tr.target_work_id
		WHERE ((s.id IS NOT NULL AND s.start_page <= s.end_page)
			OR (a.source_chapter_id IS NULL
				AND EXISTS (SELECT 1 FROM page_keys WHERE work_id = tr.source_work_id AND page_number = a.source_from)
				AND EXISTS (SELECT 1 FROM page_keys WHERE work_id = tr.source_work_id AND page_number = a.source_to)))
		AND ((t.id IS NOT NULL AND t.start_page <= t.end_page)
			OR (a.target_chapter_id IS NULL
				AND EXISTS (SELECT 1 FROM page_keys WHERE work_id = tr.target_work_id AND page_number = a.target_from)
				AND EXISTS (SELECT 1 FROM page_keys WHERE work_id = tr.target_work_id AND page_number = a.target_to)))
	)`
const translationOutlinePairs = translationOutlineRanges + `, members AS (
		SELECT m.chapter_id, m.composition_id, m.language, m.kind, m.extent
		FROM composition_publications m JOIN chapters p ON p.id = m.chapter_id
		JOIN works w ON w.id = p.work_id JOIN compositions c ON c.id=m.composition_id
		WHERE (` + compositionPublicStateSQL + `) AND m.chapter_id IN (SELECT source_chapter_id FROM pairs UNION SELECT target_chapter_id FROM pairs)
			AND ` + compositionVisibleSQL + `
	)
	SELECT tr.id, s.title, COALESCE(s.language,''), s.numbering_style, s.page_offset,
		t.title, COALESCE(t.language,''), t.numbering_style, t.page_offset,
		p.id, p.source_chapter_id, p.source_from, p.source_to, COALESCE(p.source_title,''),
		p.target_chapter_id, p.target_from, p.target_to, COALESCE(p.target_title,''),
		COALESCE(mt.composition_id,0), COALESCE(ms.language,''), COALESCE(ms.kind,''), COALESCE(ms.extent,''),
		COALESCE(mt.language,''), COALESCE(mt.kind,''), COALESCE(mt.extent,'')
	FROM selected tr
	JOIN works s ON s.id = tr.source_work_id JOIN works t ON t.id = tr.target_work_id
	LEFT JOIN pairs p ON p.translation_id = tr.id
	LEFT JOIN members ms ON ms.chapter_id = p.source_chapter_id
	LEFT JOIN members mt ON mt.chapter_id = p.target_chapter_id AND mt.composition_id = ms.composition_id
	ORDER BY tr.id, p.source_from, p.target_from, p.id`

func (r *TranslationRepository) OutlineData(ctx context.Context, translations []models.Translation, staff bool) (map[int64]OutlineData, error) {
	out := make(map[int64]OutlineData, len(translations))
	var aligned, hosted []int64
	for _, t := range translations {
		if t.TargetWorkID == nil {
			hosted = append(hosted, t.ID)
		} else {
			aligned = append(aligned, t.ID)
		}
	}
	if len(aligned) > 0 {
		if err := r.outlinePairs(ctx, aligned, out); err != nil {
			return nil, err
		}
	}
	if len(hosted) > 0 {
		rows, err := r.pool.Query(ctx, `SELECT tp.translation_id,p.page_number,tp.reviewed
			FROM translation_pages tp JOIN translations tr ON tr.id = tp.translation_id
			JOIN all_pages p ON p.id = tp.page_id AND p.work_id = tr.source_work_id
			WHERE tp.translation_id = ANY($1::bigint[]) AND `+translationPageVisibleSQL+`
			ORDER BY tp.translation_id,p.page_number`, hosted, staff)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var id int64
			var p models.TranslationPageInfo
			if err := rows.Scan(&id, &p.Number, &p.Reviewed); err != nil {
				return nil, err
			}
			data := out[id]
			data.Pages = append(data.Pages, p)
			out[id] = data
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
	}
	return out, nil
}

func (r *TranslationRepository) outlinePairs(ctx context.Context, ids []int64, out map[int64]OutlineData) error {
	rows, err := r.pool.Query(ctx, translationOutlinePairs, ids)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var alignmentID *int64
		var pair OutlinePair
		var source, target OutlineWork
		if err := rows.Scan(&id, &source.Title, &source.Language, &source.NumberingStyle, &source.PageOffset,
			&target.Title, &target.Language, &target.NumberingStyle, &target.PageOffset,
			&alignmentID, &pair.Source.ChapterID, &pair.Source.From, &pair.Source.To, &pair.SourceTitle,
			&pair.Target.ChapterID, &pair.Target.From, &pair.Target.To, &pair.TargetTitle,
			&pair.TargetMember.ID, &pair.SourceMember.Language, &pair.SourceMember.Kind, &pair.SourceMember.Extent,
			&pair.TargetMember.Language, &pair.TargetMember.Kind, &pair.TargetMember.Extent); err != nil {
			return err
		}
		data := out[id]
		data.Source, data.Target = source, target
		if alignmentID != nil {
			pair.ID = *alignmentID
			pair.SourceMember.ID = pair.TargetMember.ID
			data.Pairs = append(data.Pairs, pair)
		}
		out[id] = data
	}
	return rows.Err()
}

func (r *TranslationRepository) WorkExists(ctx context.Context, workID int64) (bool, error) {
	var exists bool
	err := r.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM works WHERE id = $1)`, workID).Scan(&exists)
	return exists, err
}
