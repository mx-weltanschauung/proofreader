package api

import (
	"context"
	"fmt"

	"proofreader/internal/staticsite"
)

func (s *StaticSource) WithEvents(events StaticEvents, chapters closedChapterLister) *StaticSource {
	s.events, s.eventChapters = events, chapters
	return s
}

func (s *StaticSource) Organizations(ctx context.Context) ([]staticsite.Organization, error) {
	if s.events == nil {
		return nil, nil
	}
	closed, err := fullClosedSet(ctx, s.closed)
	if err != nil {
		return nil, fmt.Errorf("закрытые работы: %w", err)
	}
	chapters, err := allClosedChapters(ctx, s.eventChapters)
	if err != nil {
		return nil, fmt.Errorf("закрытые главы: %w", err)
	}
	orgs, err := s.events.Organizations(ctx)
	if err != nil {
		return nil, err
	}
	var out []staticsite.Organization
	for _, org := range orgs {
		public, ok := visibleOrganization(&org, closed, chapters, false)
		if !ok {
			continue
		}
		o := staticsite.Organization{EventOrganization: public.EventOrganization}
		for _, kind := range public.Kinds {
			k := staticsite.EventKind{Title: kind.Title}
			for _, summary := range kind.Events {
				event, err := s.events.EventDetail(ctx, summary.Slug)
				if err != nil {
					return nil, fmt.Errorf("повестка события %q: %w", summary.Slug, err)
				}
				if event, ok := visibleEvent(event, closed, chapters, false); ok {
					k.Events = append(k.Events, *event)
				}
			}
			if len(k.Events) > 0 {
				o.Kinds = append(o.Kinds, k)
			}
		}
		if len(o.Kinds) > 0 {
			out = append(out, o)
		}
	}
	return out, nil
}
