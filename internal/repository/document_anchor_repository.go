package repository

import (
	"context"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

var (
	ErrDocumentAnnotationConflict         = errors.New("document edition changed")
	ErrDocumentSelection                  = errors.New("invalid document selection")
	ErrDocumentAnnotationMissing          = errors.New("document publication unavailable")
	ErrDocumentCutReferenced              = errors.New("document cut is in use")
	ErrDocumentAnnotationCreationDisabled = errors.New("document annotation creation disabled")
)

type DocumentSnapshotBuilder func(context.Context, pgx.Tx, *models.Document) (models.DocumentAnchorSnapshot, error)

func lockedAnnotationDocument(ctx context.Context, tx pgx.Tx, id int64) (*models.Document, error) {
	doc := &models.Document{}
	err := scanDocument(tx.QueryRow(ctx, "SELECT "+documentColumns+" FROM documents WHERE id=$1 FOR UPDATE", id), doc)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrDocumentAnnotationMissing
	}
	return doc, err
}

func insertDocumentAnchor(
	ctx context.Context,
	tx pgx.Tx,
	documentID int64,
	in models.DocumentAnnotationInput,
	build DocumentSnapshotBuilder,
) (int64, error) {
	doc, err := lockedAnnotationDocument(ctx, tx, documentID)
	if err != nil {
		return 0, err
	}
	if doc.PublishedAt == nil {
		return 0, ErrDocumentAnnotationMissing
	}
	if in.PublicationRevision != doc.PublicationRevision {
		return 0, ErrDocumentAnnotationConflict
	}
	snapshot, err := build(ctx, tx, doc)
	if err != nil {
		return 0, err
	}
	if snapshot.Token != in.RenderToken {
		return 0, ErrDocumentAnnotationConflict
	}

	anchor, ok := selectDocumentAnchor(snapshot, in)
	if !ok {
		return 0, ErrDocumentSelection
	}
	var cut, work, first, last any
	version := ""
	if source := anchor.Source; source != nil {
		cut, work, first, last, version = source.CutID, source.WorkID, source.First, source.Last, source.Version
		var open bool
		err := tx.QueryRow(ctx, "SELECT document_cut_range_open($1,$2,$3)", work, first, last).Scan(&open)
		if err != nil {
			return 0, err
		}
		if !open {
			return 0, ErrDocumentAnnotationMissing
		}
	}
	var id int64
	err = tx.QueryRow(ctx, `
		INSERT INTO document_anchors (
			document_id, original_revision, checked_revision, kind, block_key, block_hash,
			before_hash, after_hash, start_offset, end_offset, excerpt, left_context, right_context,
			cut_id, source_work_id, source_first, source_last, source_version
		) VALUES ($1,$2,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
		documentID, doc.PublicationRevision, anchor.Kind, anchor.BlockKey, anchor.BlockHash,
		anchor.BeforeHash, anchor.AfterHash, anchor.Start, anchor.End, anchor.Excerpt, anchor.Left, anchor.Right,
		cut, work, first, last, version).Scan(&id)
	return id, err
}

func selectDocumentAnchor(snapshot models.DocumentAnchorSnapshot, in models.DocumentAnnotationInput) (models.DocumentAnchor, bool) {
	if in.Target == models.DocumentTarget && in.Selection == nil {
		return models.DocumentAnchor{Kind: models.AnchorWhole}, true
	}
	s := in.Selection
	if in.Target != models.DocumentQuoteTarget || s == nil || s.Start < 0 ||
		s.End <= s.Start || s.End-s.Start > 4000 {
		return models.DocumentAnchor{}, false
	}
	for i, block := range snapshot.Blocks {
		if block.Key != s.Block {
			continue
		}
		text := []rune(block.Text)
		if s.End > len(text) || s.Text != string(text[s.Start:s.End]) || strings.TrimSpace(s.Text) == "" {
			return models.DocumentAnchor{}, false
		}
		return describeDocumentAnchor(snapshot, i, s.Start, s.End), true
	}
	return models.DocumentAnchor{}, false
}

func describeDocumentAnchor(s models.DocumentAnchorSnapshot, index, start, end int) models.DocumentAnchor {
	block := s.Blocks[index]
	runes := []rune(block.Text)
	anchor := models.DocumentAnchor{
		Kind: models.AnchorAuthor, State: models.AnchorAttached,
		BlockKey: block.Key, BlockHash: block.Hash, Source: block.Source,
		Start: start, End: end, Excerpt: string(runes[start:end]),
		Left:  string(runes[max(0, start-64):start]),
		Right: string(runes[end:min(len(runes), end+64)]),
	}
	if index > 0 {
		anchor.BeforeHash = s.Blocks[index-1].Hash
	}
	if index+1 < len(s.Blocks) {
		anchor.AfterHash = s.Blocks[index+1].Hash
	}
	if block.Source != nil {
		anchor.Kind = models.AnchorCut
	}
	return anchor
}

func sameAnchorSource(a, b *models.DocumentAnchorSource) bool {
	if a == nil || b == nil {
		return a == b
	}
	return a.CutID == b.CutID && a.WorkID == b.WorkID
}

func countAnchorBlocks(s models.DocumentAnchorSnapshot, hash string, source *models.DocumentAnchorSource) int {
	count := 0
	for _, block := range s.Blocks {
		if sameAnchorSource(block.Source, source) && (hash == "" || block.Hash == hash) {
			count++
		}
	}
	return count
}

func matchingDocumentAnchor(s models.DocumentAnchorSnapshot, anchor models.DocumentAnchor, unique bool) (models.DocumentAnchor, bool) {
	var result models.DocumentAnchor
	found := false
	for i, block := range s.Blocks {
		if !sameAnchorSource(block.Source, anchor.Source) {
			continue
		}
		var candidates []models.DocumentAnchor
		text := []rune(block.Text)
		if block.Hash == anchor.BlockHash && anchor.End <= len(text) && anchor.Start < anchor.End &&
			string(text[anchor.Start:anchor.End]) == anchor.Excerpt {
			candidates = append(candidates, describeDocumentAnchor(s, i, anchor.Start, anchor.End))
		} else {
			for next, runeStart := 0, 0; next < len(block.Text); {
				at := strings.Index(block.Text[next:], anchor.Excerpt)
				if at < 0 {
					break
				}
				offset := runeStart + len([]rune(block.Text[next:next+at]))
				end := offset + len([]rune(anchor.Excerpt))
				candidate := describeDocumentAnchor(s, i, offset, end)
				if strings.HasSuffix(candidate.Left, anchor.Left) && strings.HasPrefix(candidate.Right, anchor.Right) {
					candidates = append(candidates, candidate)
				}
				next += at + len(string(text[offset]))
				runeStart = offset + 1
			}
		}

		for _, candidate := range candidates {
			if !unique && (anchor.BeforeHash != candidate.BeforeHash || anchor.AfterHash != candidate.AfterHash) {
				continue
			}
			if found {
				return models.DocumentAnchor{}, false
			}
			found = true
			result = candidate
		}
	}
	return result, found
}

func moveDocumentAnchor(old, next models.DocumentAnchorSnapshot, anchor models.DocumentAnchor) (models.DocumentAnchor, bool) {
	if anchor.State != models.AnchorAttached || anchor.Excerpt == "" {
		return models.DocumentAnchor{}, false
	}
	unique := countAnchorBlocks(old, anchor.BlockHash, anchor.Source) == 1 &&
		countAnchorBlocks(next, anchor.BlockHash, anchor.Source) == 1
	if anchor.Source != nil {
		unique = countAnchorBlocks(old, "", anchor.Source) == 1 &&
			countAnchorBlocks(next, "", anchor.Source) == 1
	}
	previous, found := matchingDocumentAnchor(old, anchor, unique)
	if !found || previous.BlockKey != anchor.BlockKey {
		return models.DocumentAnchor{}, false
	}
	return matchingDocumentAnchor(next, anchor, unique)
}

func remapDocumentAnchors(ctx context.Context, tx pgx.Tx, old, updated *models.Document, build DocumentSnapshotBuilder) error {
	rows, err := tx.Query(ctx, `
		SELECT id, kind, state, block_key, block_hash, before_hash, after_hash,
		       start_offset, end_offset, excerpt, left_context, right_context,
		       COALESCE(cut_id,0), COALESCE(source_work_id,0),
		       COALESCE(source_first,0), COALESCE(source_last,0), source_version
		FROM document_anchors WHERE document_id=$1 FOR UPDATE`, old.ID)
	if err != nil {
		return err
	}
	var anchors []models.DocumentAnchor
	for rows.Next() {
		var a models.DocumentAnchor
		var source models.DocumentAnchorSource
		if err := rows.Scan(&a.ID, &a.Kind, &a.State, &a.BlockKey, &a.BlockHash, &a.BeforeHash, &a.AfterHash,
			&a.Start, &a.End, &a.Excerpt, &a.Left, &a.Right,
			&source.CutID, &source.WorkID, &source.First, &source.Last, &source.Version); err != nil {
			rows.Close()
			return err
		}
		if a.Kind == models.AnchorCut {
			a.Source = &source
		}
		anchors = append(anchors, a)
	}
	rows.Close()
	if err := rows.Err(); err != nil || len(anchors) == 0 {
		return err
	}

	var before, after models.DocumentAnchorSnapshot
	if build != nil {
		before, err = build(ctx, tx, old)
		if err != nil {
			return err
		}
		after, err = build(ctx, tx, updated)
		if err != nil {
			return err
		}
	}
	for _, a := range anchors {
		next, ok := moveDocumentAnchor(before, after, a)
		state := models.AnchorDetached
		if ok || a.Kind == models.AnchorWhole {
			state = models.AnchorAttached
		}
		version := ""
		if a.Source != nil {
			version = a.Source.Version
		}
		if next.Source != nil {
			version = next.Source.Version
		}
		_, err := tx.Exec(ctx, `
			UPDATE document_anchors SET checked_revision=$2, state=$3, block_key=$4, block_hash=$5,
			    before_hash=$6, after_hash=$7, start_offset=$8, end_offset=$9, excerpt=$10,
			    left_context=$11, right_context=$12, source_version=$13
			WHERE id=$1`, a.ID, updated.PublicationRevision, state, next.BlockKey, next.BlockHash,
			next.BeforeHash, next.AfterHash, next.Start, next.End, next.Excerpt, next.Left, next.Right, version)
		if err != nil {
			return err
		}
	}
	return nil
}

func lockAnchorPublication(ctx context.Context, tx pgx.Tx, anchorID int64, revision int64, requireRevision bool) error {
	var documentID *int64
	err := tx.QueryRow(ctx, "SELECT document_id FROM document_anchors WHERE id=$1", anchorID).Scan(&documentID)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrCommentNotFound
	}
	if err != nil {
		return err
	}
	if documentID == nil {
		return ErrCommentNotFound
	}
	d, err := lockedAnnotationDocument(ctx, tx, *documentID)
	if errors.Is(err, ErrDocumentAnnotationMissing) {
		return ErrCommentNotFound
	}
	if err != nil {
		return err
	}
	var open bool
	if err := tx.QueryRow(ctx, "SELECT document_anchor_open($1)", anchorID).Scan(&open); err != nil {
		return err
	}
	if !open {
		return ErrCommentNotFound
	}
	if requireRevision && (revision < 1 || revision != d.PublicationRevision) {
		return ErrDocumentAnnotationConflict
	}
	return nil
}
