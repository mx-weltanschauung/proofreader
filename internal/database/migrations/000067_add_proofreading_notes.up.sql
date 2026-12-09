ALTER TABLE margin_notes
    ADD COLUMN kind TEXT NOT NULL DEFAULT 'personal',
    ADD COLUMN proofreading_status TEXT NOT NULL DEFAULT '',
    ADD CONSTRAINT margin_notes_kind_shape CHECK (
        (kind = 'personal' AND proofreading_status = '')
        OR (kind = 'proofreading' AND target = 'quote'
            AND proofreading_status IN ('open', 'resolved'))
    );

CREATE INDEX margin_notes_proofreading_work_idx ON margin_notes (work_id, start_page_id)
    WHERE kind = 'proofreading';
