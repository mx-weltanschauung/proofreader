package models

import (
	"bytes"
	"cmp"
	"encoding/json"
	"errors"
	"regexp"
	"slices"
)

var (
	parallelHash       = regexp.MustCompile(`^[a-f0-9]{64}$`)
	ErrParallelEntries = errors.New("Проверьте границы, адреса и порядок соответствий")
)

type ParallelLocation struct {
	Page   int    `json:"page"`
	Block  int    `json:"block"`
	Hash   string `json:"hash"`
	Offset int    `json:"offset"`
}

// Значение 0 допустимо для номера блока и смещения. Отсутствие поля
// и JSON null не должны превращаться в адрес начала первого блока.
func (location *ParallelLocation) UnmarshalJSON(body []byte) error {
	var wire struct {
		Page   *int   `json:"page"`
		Block  *int   `json:"block"`
		Hash   string `json:"hash"`
		Offset *int   `json:"offset"`
	}
	d := json.NewDecoder(bytes.NewReader(body))
	d.DisallowUnknownFields()
	if err := d.Decode(&wire); err != nil {
		return err
	}
	if wire.Page == nil || wire.Block == nil || wire.Offset == nil {
		return ErrParallelEntries
	}
	*location = ParallelLocation{Page: *wire.Page, Block: *wire.Block, Hash: wire.Hash, Offset: *wire.Offset}
	return nil
}

type ParallelKnot struct {
	A ParallelLocation `json:"a"`
	B ParallelLocation `json:"b"`
}

type ParallelGap struct {
	From ParallelKnot `json:"from"`
	To   ParallelKnot `json:"to"`
}

type ParallelEntries struct {
	Points []ParallelKnot `json:"points"`
	Gaps   []ParallelGap  `json:"gaps"`
	Start  *ParallelKnot  `json:"start"`
	End    *ParallelKnot  `json:"end"`
}

type ParallelMap struct {
	Format      int    `json:"format"`
	Revision    *int64 `json:"revision,omitempty"`
	SourceToken string `json:"source_token,omitempty"`
	Status      string `json:"status"`
	*ParallelEntries
}

type ParallelMapInput struct {
	Format       int    `json:"format"`
	Revision     *int64 `json:"revision"`
	SourceToken  string `json:"source_token"`
	ReplaceStale bool   `json:"replace_stale,omitempty"`
	ParallelEntries
}

func (in ParallelMapInput) ValidHeader() bool {
	return in.Format == 1 && in.Revision != nil && *in.Revision >= 0 && parallelHash.MatchString(in.SourceToken)
}

func compareParallel(a, b ParallelLocation) int {
	if a.Page != b.Page {
		return cmp.Compare(a.Page, b.Page)
	}
	if a.Block != b.Block {
		return cmp.Compare(a.Block, b.Block)
	}
	return cmp.Compare(a.Offset, b.Offset)
}

func (entries ParallelEntries) Validate(startA, endA, startB, endB int) error {
	type node struct {
		ParallelKnot
		gap *ParallelGap
	}
	if entries.Points == nil || entries.Gaps == nil || len(entries.Points)+2*len(entries.Gaps) > 1000 {
		return ErrParallelEntries
	}
	nodes := make([]node, 0, len(entries.Points)+2*len(entries.Gaps)+2)
	for _, knot := range entries.Points {
		nodes = append(nodes, node{knot, nil})
	}
	for i := range entries.Gaps {
		gap := &entries.Gaps[i]
		a, b := compareParallel(gap.From.A, gap.To.A), compareParallel(gap.From.B, gap.To.B)
		if !(a == 0 && b < 0 || a < 0 && b == 0) {
			return ErrParallelEntries
		}
		nodes = append(nodes, node{gap.From, gap}, node{gap.To, gap})
	}

	edgeCount := 0
	for _, edge := range []*ParallelKnot{entries.Start, entries.End} {
		if edge == nil {
			continue
		}
		edgeCount++
		if !slices.ContainsFunc(nodes, func(n node) bool { return n.gap != nil && n.ParallelKnot == *edge }) {
			nodes = append(nodes, node{*edge, nil})
		}
	}
	if len(entries.Points)+2*len(entries.Gaps)+edgeCount > 1000 ||
		(entries.Start != nil && entries.End != nil &&
			(compareParallel(entries.Start.A, entries.End.A) >= 0 || compareParallel(entries.Start.B, entries.End.B) >= 0)) {
		return ErrParallelEntries
	}

	seenA, seenB := map[[2]int]string{}, map[[2]int]string{}
	valid := func(location ParallelLocation, start, end int, seen map[[2]int]string) bool {
		k := [2]int{location.Page, location.Block}
		if was, ok := seen[k]; ok && was != location.Hash {
			return false
		}
		seen[k] = location.Hash
		return location.Page >= start && location.Page <= end && location.Page > 0 &&
			location.Block >= 0 && location.Block <= 1<<31-1 && location.Offset >= 0 && location.Offset <= 1<<31-1 && parallelHash.MatchString(location.Hash)
	}
	slices.SortFunc(nodes, func(a, b node) int {
		if order := compareParallel(a.A, b.A); order != 0 {
			return order
		}
		return compareParallel(a.B, b.B)
	})
	for i, n := range nodes {
		if !valid(n.A, startA, endA, seenA) || !valid(n.B, startB, endB, seenB) ||
			(entries.Start != nil && (compareParallel(n.A, entries.Start.A) < 0 || compareParallel(n.B, entries.Start.B) < 0)) ||
			(entries.End != nil && (compareParallel(n.A, entries.End.A) > 0 || compareParallel(n.B, entries.End.B) > 0)) {
			return ErrParallelEntries
		}
		if i == 0 {
			continue
		}
		prev := nodes[i-1]
		a, b := compareParallel(prev.A, n.A), compareParallel(prev.B, n.B)
		if b > 0 || (a == 0 && b == 0) || ((a == 0 || b == 0) && (n.gap == nil || prev.gap != n.gap)) {
			return ErrParallelEntries
		}
	}
	return nil
}
