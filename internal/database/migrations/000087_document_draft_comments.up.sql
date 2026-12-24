CREATE TABLE document_draft_comments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    document_id BIGINT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    owner_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    author_nickname TEXT NOT NULL,
    body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    draft_revision BIGINT NOT NULL CHECK (draft_revision >= 0)
);

CREATE INDEX document_draft_comments_document_order
    ON document_draft_comments (document_id, created_at DESC, id DESC);
CREATE INDEX document_draft_comments_owner ON document_draft_comments (owner_id);

-- Удаление читателя обнуляет владельца статьи в обоих путях удаления аккаунта.
CREATE FUNCTION delete_draft_comments_on_owner_removal() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM document_draft_comments WHERE document_id = OLD.id;
    RETURN NEW;
END;
$$;

CREATE TRIGGER delete_draft_comments_on_owner_removal
    BEFORE UPDATE OF owner_id ON documents
    FOR EACH ROW WHEN (OLD.owner_id IS NOT NULL AND NEW.owner_id IS NULL AND OLD.author_nickname <> '')
    EXECUTE FUNCTION delete_draft_comments_on_owner_removal();
