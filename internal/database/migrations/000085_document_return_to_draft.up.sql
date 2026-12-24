ALTER TABLE documents
    ADD COLUMN returned_to_draft boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT documents_returned_to_draft_requires_withdrawal
        CHECK (NOT returned_to_draft OR (was_published AND published_at IS NULL));
