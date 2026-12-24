BEGIN;

LOCK TABLE documents IN ACCESS EXCLUSIVE MODE;

DELETE FROM document_share_links AS link
USING documents AS doc
WHERE link.document_id = doc.id AND doc.returned_to_draft;

ALTER TABLE documents DROP COLUMN returned_to_draft;

COMMIT;
