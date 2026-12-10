ALTER TABLE pages
    ADD COLUMN paragraph_start text NOT NULL DEFAULT 'auto'
    CHECK (paragraph_start IN ('auto', 'continue', 'new_paragraph'));
