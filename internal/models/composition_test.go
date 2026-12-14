package models

import "testing"

func TestCompositionInput(t *testing.T) {
	for _, date := range []string{"", "1923", "1923-06", "1923-06-20", "0000", "1923-02-29", "1923-6"} {
		t.Run(date, func(t *testing.T) {
			member := CompositionMemberInput{WorkID: 1, ChapterID: 2, CompositionDescription: CompositionDescription{Language: " RU ", Kind: "unknown", Extent: "unknown"},
				Evidence: " Сверено ", Checked: CompositionSnapshot{Title: "Доклад", StartPage: 1, EndPage: 3}}
			in := CompositionInput{Title: " Доклад ", DateText: date, AuthorIDs: []int64{9},
				Publications: []CompositionMemberInput{member, member}}
			in.Publications[1].ChapterID++
			valid := date == "" || date == "1923" || date == "1923-06" || date == "1923-06-20"
			if err := in.Validate(true); (err == nil) != valid {
				t.Fatalf("date %q: %v", date, err)
			}
			if !valid {
				return
			}
			if in.Title != "Доклад" || in.Publications[0].Language != "ru" || in.Publications[0].Evidence != "Сверено" {
				t.Fatalf("normalization: %+v", in)
			}
			in.AuthorIDs = []int64{9, 9}
			if in.Validate(true) == nil {
				t.Fatal("duplicate author accepted")
			}
			in.AuthorIDs = nil
			in.Publications[1].ChapterID = member.ChapterID
			in.Publications[1].WorkID++
			if in.Validate(true) == nil {
				t.Fatal("duplicate chapter accepted")
			}
		})
	}
}

func TestCompositionBibliographyValidation(t *testing.T) {
	empty := []CompositionVersionInput{}
	for _, tc := range []struct {
		name         string
		b            CompositionBibliography
		publications []CompositionMemberInput
		wantError    bool
	}{
		{name: "default draft", publications: []CompositionMemberInput{}},
		{name: "null publications", wantError: true},
		{name: "invalid date", b: CompositionBibliography{WrittenDate: "1923-02-29"}, publications: []CompositionMemberInput{}, wantError: true},
		{name: "invalid language", b: CompositionBibliography{OriginalLanguage: "?"}, publications: []CompositionMemberInput{}, wantError: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			in := CompositionInput{Title: "Очерк", Bibliography: &tc.b, Versions: &empty, Publications: tc.publications}
			if err := in.Validate(true); (err != nil) != tc.wantError {
				t.Fatalf("validation: %v", err)
			}
			if !tc.wantError && in.Bibliography.State != "draft" {
				t.Fatalf("state=%q", in.Bibliography.State)
			}
		})
	}
}
