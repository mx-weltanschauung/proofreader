package staticsite

import (
	"context"
	"fmt"
	"strings"

	"proofreader/internal/models"
)

type agendaSection struct {
	anchor, title string
	entries       []agendaEntry
}

type agendaEntry struct {
	label string
	links []catalogLink
}

// eventAgenda оставляет только собранные цели. Якорь берётся из хранимой
// позиции пункта и сохраняется, даже когда предыдущие пункты скрыты.
func (g *Generator) eventAgenda(sections []models.EventSection) []agendaSection {
	var agenda []agendaSection
	for _, section := range sections {
		s := agendaSection{anchor: fmt.Sprintf("section-%d", section.Position+1), title: section.Title}
		for _, entry := range section.Entries {
			e := agendaEntry{label: OneLine(entry.Label)}
			for _, target := range entry.Targets {
				if path := g.eventTarget(target); path != "" {
					label := OneLine(target.Label)
					if label == "" {
						label = OneLine(target.Title)
					}
					e.links = append(e.links, catalogLink{title: label, target: path})
				}
			}
			if len(e.links) > 0 {
				s.entries = append(s.entries, e)
			}
		}
		if len(s.entries) > 0 {
			agenda = append(agenda, s)
		}
	}
	return agenda
}

func (g *Generator) eventTarget(t models.EventTarget) string {
	if t.Broken || t.Closed || t.WorkID == nil {
		return ""
	}
	switch t.Kind {
	case models.EventTargetWork:
		return g.works[*t.WorkID]
	case models.EventTargetChapter:
		if t.ChapterID != nil {
			return g.chapterTarget(*t.WorkID, *t.ChapterID)
		}
	}
	return ""
}

func (g *Generator) writeEvents(ctx context.Context) ([]models.EventOrganization, error) {
	orgs, err := g.Src.Organizations(ctx)
	if err != nil {
		return nil, fmt.Errorf("организации и события: %w", err)
	}
	var written []models.EventOrganization
	for _, org := range orgs {
		var listing strings.Builder
		p := OrganizationFile(org.ID)
		for _, kind := range org.Kinds {
			var events strings.Builder
			for _, event := range kind.Events {
				agenda := g.eventAgenda(event.Sections)
				if len(agenda) == 0 {
					continue
				}
				if err := g.writeEvent(org.EventOrganization, event.Event, agenda); err != nil {
					return nil, err
				}
				fmt.Fprintf(&events, `<li><a href="%s">%s</a>`, Esc(rel(p, EventFile(event.ID))), Esc(OneLine(event.Title)))
				if date := OneLine(event.Dates); date != "" {
					fmt.Fprintf(&events, " <small>%s</small>", Esc(date))
				}
				events.WriteString("</li>\n")
			}
			if events.Len() > 0 {
				fmt.Fprintf(&listing, "<section><h2>%s</h2>\n<ul>\n%s</ul></section>\n", Esc(OneLine(kind.Title)), events.String())
			}
		}
		if listing.Len() == 0 {
			continue
		}
		var b strings.Builder
		fmt.Fprintf(&b, `<h1 class="event-heading">%s</h1>`+"\n", Esc(OneLine(org.Title)))
		if description := OneLine(org.Description); description != "" {
			fmt.Fprintf(&b, "<p>%s</p>\n", Esc(description))
		}
		b.WriteString(listing.String())
		if err := g.write(p, g.page(shell{path: p, title: org.Title, body: b.String()})); err != nil {
			return nil, err
		}
		written = append(written, org.EventOrganization)
	}
	return written, nil
}

func (g *Generator) writeEvent(org models.EventOrganization, event models.Event, agenda []agendaSection) error {
	p := EventFile(event.ID)
	var b strings.Builder
	fmt.Fprintf(&b, `<h1 class="event-heading">%s</h1>`+"\n", Esc(OneLine(event.Title)))
	var details []string
	for _, text := range []string{event.Dates, event.Place} {
		if detail := OneLine(text); detail != "" {
			details = append(details, detail)
		}
	}
	if len(details) > 0 {
		fmt.Fprintf(&b, "<p>%s</p>\n", Esc(strings.Join(details, ", ")))
	}
	if description := OneLine(event.Description); description != "" {
		fmt.Fprintf(&b, "<p>%s</p>\n", Esc(description))
	}
	b.WriteString(`<nav class="toc" aria-label="Повестка"><h2>Повестка</h2><ul>` + "\n")
	for _, section := range agenda {
		writeCatalogLink(&b, "#"+section.anchor, section.title)
	}
	b.WriteString("</ul></nav>\n")
	for _, section := range agenda {
		fmt.Fprintf(&b, `<section><h2 id="%s" tabindex="-1">%s</h2><ul>`+"\n", section.anchor, Esc(OneLine(section.title)))
		for _, entry := range section.entries {
			if len(entry.links) == 1 && (entry.label == "" || entry.label == entry.links[0].title) {
				writeCatalogLink(&b, rel(p, entry.links[0].target), entry.links[0].title)
				continue
			}
			fmt.Fprintf(&b, "<li>%s<ul>\n", Esc(entry.label))
			for _, link := range entry.links {
				writeCatalogLink(&b, rel(p, link.target), link.title)
			}
			b.WriteString("</ul></li>\n")
		}
		b.WriteString("</ul></section>\n")
	}
	g.addTitle("event", event.Title, org.Title, p)
	return g.write(p, g.page(shell{path: p, title: event.Title, body: b.String(),
		crumbs: []crumb{{org.Title, OrganizationFile(org.ID)}}}))
}
