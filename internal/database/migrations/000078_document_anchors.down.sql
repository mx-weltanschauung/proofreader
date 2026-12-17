DO $$
BEGIN
    IF EXISTS (SELECT FROM document_anchors) THEN
        RAISE EXCEPTION 'document anchors still exist';
    END IF;
END;
$$;

DROP FUNCTION document_anchor_view(bigint);
DROP FUNCTION document_anchor_attached(bigint);
DROP FUNCTION document_anchor_open(bigint);
DROP FUNCTION document_cut_range_open(bigint, int, int);
DROP TRIGGER clean_margin_note_document_anchor ON margin_notes;
DROP TRIGGER clean_reader_comment_document_anchor ON reader_comments;
DROP FUNCTION clean_document_anchor();
DROP TRIGGER clear_deleted_document_anchor ON document_anchors;
DROP FUNCTION clear_deleted_document_anchor();

ALTER TABLE margin_notes
    DROP CONSTRAINT margin_notes_target_branch,
    DROP CONSTRAINT margin_notes_target_check,
    DROP COLUMN document_anchor_id,
    ALTER COLUMN work_id SET NOT NULL,
    ADD CONSTRAINT margin_notes_target_check CHECK (target IN ('work', 'chapter', 'quote'));
ALTER TABLE reader_comments
    DROP CONSTRAINT reader_comments_target_branch,
    DROP CONSTRAINT reader_comments_target_check,
    DROP COLUMN document_anchor_id,
    ALTER COLUMN work_id SET NOT NULL,
    ADD CONSTRAINT reader_comments_target_check CHECK (target IN ('work', 'chapter', 'quote'));
DROP TABLE document_anchors;
ALTER TABLE documents DROP COLUMN publication_revision;
