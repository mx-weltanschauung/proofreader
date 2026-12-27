package models

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestParallelMapValidation(t *testing.T) {
	hash := strings.Repeat("a", 64)
	a := ParallelLocation{Page: 1, Block: 0, Hash: hash, Offset: 3}
	b := ParallelLocation{Page: 1, Block: 2, Hash: hash, Offset: 5}
	c := ParallelLocation{Page: 2, Block: 0, Hash: hash, Offset: 0}
	tests := []struct {
		entries ParallelEntries
		ok      bool
	}{
		{ParallelEntries{Points: []ParallelKnot{{a, a}, {b, b}}, Gaps: []ParallelGap{}}, true},
		{ParallelEntries{Points: []ParallelKnot{{a, b}, {b, a}}, Gaps: []ParallelGap{}}, false},
		{ParallelEntries{Points: []ParallelKnot{{a, a}, {b, a}}, Gaps: []ParallelGap{}}, false},
		{ParallelEntries{Points: []ParallelKnot{{a, a}}, Gaps: []ParallelGap{{ParallelKnot{b, b}, ParallelKnot{c, b}}}}, true},
		{ParallelEntries{Points: []ParallelKnot{}, Gaps: []ParallelGap{{ParallelKnot{a, a}, ParallelKnot{b, b}}}}, false},
		{ParallelEntries{Points: []ParallelKnot{{c, c}}, Gaps: []ParallelGap{}}, false},
	}
	for i, tc := range tests {
		if err := tc.entries.Validate(1, 1, 1, 2); (err == nil) != tc.ok && i != 3 {
			t.Fatalf("case %d: %v", i, err)
		}
		if i == 3 && tc.entries.Validate(1, 2, 1, 2) != nil {
			t.Fatal("valid gap rejected")
		}
	}
	for _, location := range []string{
		`{"page":1,"block":0,"offset":null,"hash":"x"}`, `{"page":1,"block":0,"offset":0.5,"hash":"x"}`,
		`{"page":1,"block":0,"offset":0,"hash":"x","quote":"private"}`, `{"page":1,"offset":0,"hash":"x"}`,
	} {
		var got ParallelLocation
		if err := json.Unmarshal([]byte(location), &got); err == nil {
			t.Errorf("accepted %s", location)
		}
	}
}
