package api

import (
	"context"
	"fmt"

	"proofreader/internal/models"
	"proofreader/internal/staticsite"
)

func (s *StaticSource) WithVersions(versions StaticVersionPublications, translations StaticTranslations) *StaticSource {
	s.versions, s.translations = versions, translations
	return s
}

func (s *StaticSource) Versions(ctx context.Context) ([]staticsite.VersionLink, error) {
	if s.versions == nil {
		return nil, nil
	}
	rows, err := s.versions.ListPublicVersionPublications(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]staticsite.VersionLink, 0, len(rows))
	for _, p := range rows {
		out = append(out, staticsite.VersionLink{
			CompositionID: p.CompositionID, VersionID: p.VersionID, WorkID: p.WorkID, ChapterID: p.ChapterID,
			AuthorIDs: p.AuthorIDs, CardTitle: p.CardTitle, Description: p.Description, PublicationTitle: p.PublicationTitle,
			VersionTitle: p.VersionTitle, Language: p.Language, Kind: p.Kind, Electronic: p.Electronic,
		})
	}
	return out, nil
}

func (s *StaticSource) Translations(ctx context.Context) ([]staticsite.VersionTranslation, error) {
	if s.translations == nil {
		return nil, nil
	}
	list, err := s.translations.ListPublicCorpusTranslations(ctx)
	if err != nil {
		return nil, err
	}
	var out []staticsite.VersionTranslation
	spans := make(map[int64][]models.PageSpan)
	for _, t := range list {
		items, err := s.translations.CorpusAlignments(ctx, t.ID)
		if err != nil {
			return nil, fmt.Errorf("соответствия перевода %d: %w", t.ID, err)
		}
		if len(items) > 0 && s.spans != nil {
			for _, workID := range []int64{t.SourceWorkID, t.TargetWorkID} {
				if _, ok := spans[workID]; ok {
					continue
				}
				spans[workID], err = s.spans.ClosedSpans(ctx, workID)
				if err != nil {
					return nil, fmt.Errorf("закрытые полосы работы %d: %w", workID, err)
				}
			}
		}
		translation := staticsite.VersionTranslation{
			SourceWorkID: t.SourceWorkID, TargetWorkID: t.TargetWorkID, SourceTitle: t.SourceTitle, Title: t.Title,
		}
		for _, alignment := range items {
			src, dst := alignment.Source, alignment.Target
			if src.From == nil || src.To == nil || dst.From == nil || dst.To == nil {
				continue
			}
			if alignmentVisible(alignment, spans[t.SourceWorkID], spans[t.TargetWorkID]) {
				translation.Alignments = append(translation.Alignments, alignment)
			}
		}
		out = append(out, translation)
	}
	return out, nil
}
