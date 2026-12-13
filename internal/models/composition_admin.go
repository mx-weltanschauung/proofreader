package models

type AdminCompositionFilter struct {
	Author, Title, Year, Language, Kind string
	EditionID, WorkID                   int64
	NeedsReview                         bool
}

type AdminCompositionRow struct {
	CompositionSummary
	Languages   []string `json:"languages"`
	NeedsReview bool     `json:"needs_review"`
}

type AdminCompositionSource struct {
	ID    int64  `json:"id"`
	Title string `json:"title"`
}

type AdminCompositionOptions struct {
	Languages []string                 `json:"languages"`
	Editions  []AdminCompositionSource `json:"editions"`
	Works     []AdminCompositionSource `json:"works"`
}

type AdminCompositionResults struct {
	Compositions []AdminCompositionRow   `json:"compositions"`
	Options      AdminCompositionOptions `json:"options"`
	More         bool                    `json:"more"`
}
