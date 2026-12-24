LOCK TABLE document_draft_comments IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM document_draft_comments) THEN
        RAISE EXCEPTION 'Cannot remove draft comments while the table contains comments';
    END IF;
END;
$$;

DROP TRIGGER delete_draft_comments_on_owner_removal ON documents;
DROP FUNCTION delete_draft_comments_on_owner_removal();
DROP TABLE document_draft_comments;
