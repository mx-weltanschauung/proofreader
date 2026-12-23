DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM document_publications p JOIN documents d ON d.id = p.document_id
        WHERE p.version_no > 1 OR p.published_at <> p.first_published_at
           OR p.change_note IS NOT NULL OR d.published_at IS NULL
    ) OR EXISTS (
        SELECT 1 FROM documents WHERE NOT create_new_version OR draft_change_note IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'document publication history or draft choices would be lost';
    END IF;
END $$;

DROP TABLE document_publication_cuts;
DROP FUNCTION document_cut_placeholder_ids(text);
ALTER TABLE document_cuts DROP CONSTRAINT document_cuts_document_id_id_key;
DROP TABLE document_publications;
ALTER TABLE documents
    DROP COLUMN draft_revision,
    DROP COLUMN create_new_version,
    DROP COLUMN draft_change_note,
    DROP COLUMN version_no,
    DROP COLUMN history_from_version;
