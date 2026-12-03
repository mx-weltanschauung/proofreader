DROP VIEW help_visible_requests, help_available_requests, help_corpus_available_requests;
DROP TABLE help_action_keys, help_questions;

ALTER TABLE help_offers
    DROP COLUMN retracted,
    DROP COLUMN handoff_checked,
    DROP COLUMN handoff_finding,
    DROP COLUMN handoff_remaining,
    DROP COLUMN handoff_work_id,
    DROP COLUMN handoff_page;

ALTER TABLE help_requests
    DROP COLUMN workload,
    DROP COLUMN due_date,
    DROP COLUMN material_query,
    DROP COLUMN material_fragment,
    DROP COLUMN coordination_revision,
    DROP COLUMN leader_id,
    DROP COLUMN case_closed_at,
    DROP COLUMN author_withdrawn_at,
    DROP COLUMN author_withdrawn_reason,
    DROP CONSTRAINT help_requests_material_kind_check,
    ADD CONSTRAINT help_requests_check CHECK (
        (kind = 'review' AND work_id IS NULL) OR (kind <> 'review' AND work_id IS NOT NULL AND document_id IS NULL));

CREATE VIEW help_available_requests AS
SELECT r.*, coalesce(w.edition_id, parent.edition_id) AS edition_id, coalesce(w.page_offset, 0) AS page_offset
FROM help_requests r
LEFT JOIN works w ON w.id = r.work_id
LEFT JOIN works parent ON parent.id = w.parent_work_id
WHERE r.work_id IS NULL OR (
    help_corpus_visible(r.work_id, r.chapter_id, r.page_start, r.page_end)
    AND NOT EXISTS (
        SELECT 1 FROM help_parts p
        LEFT JOIN chapters c ON c.id = r.chapter_id
        WHERE p.request_id = r.id AND r.chapter_id IS NOT NULL
          AND NOT help_corpus_visible(r.work_id, r.chapter_id,
              coalesce(p.page_start, c.start_page), coalesce(p.page_end, c.end_page))
    )
);

CREATE VIEW help_visible_requests AS
SELECT * FROM help_available_requests WHERE moderation_status = 'approved';
