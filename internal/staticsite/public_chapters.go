package staticsite

import "proofreader/internal/models"

type chapterPosition struct {
	title             string
	start, end, order int
}

// Сопоставляем главы верхнего уровня по месту в оглавлении и исходным
// границам. Выведенные полосы могли быть обрезаны на стыках или при снятии.
func matchPublicChapters(workID int64, local, public []*models.Chapter) map[int64]*models.Chapter {
	if len(public) == 0 {
		return nil
	}
	localByPosition := chaptersByPosition(workID, local)
	publicByPosition := chaptersByPosition(workID, public)
	matches := make(map[int64]*models.Chapter)
	for position, chapters := range localByPosition {
		candidates := publicByPosition[position]
		if len(chapters) == 1 && len(candidates) == 1 {
			matches[chapters[0].ID] = candidates[0]
		}
	}
	return matches
}

func chaptersByPosition(workID int64, chapters []*models.Chapter) map[chapterPosition][]*models.Chapter {
	byPosition := make(map[chapterPosition][]*models.Chapter)
	for _, chapter := range chapters {
		if chapter == nil || chapter.WorkID != workID || chapter.ParentID != nil ||
			chapter.ID <= 0 || chapter.Title == "" || chapter.StartPage <= 0 ||
			chapter.EndPage < chapter.StartPage || chapter.Closed || chapter.ClosedBy != "" {
			continue
		}
		key := chapterPosition{chapter.Title, chapter.StartPage, chapter.EndPage, chapter.OrderNumber}
		byPosition[key] = append(byPosition[key], chapter)
	}
	return byPosition
}
