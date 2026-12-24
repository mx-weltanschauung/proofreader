CREATE TABLE document_share_links (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    document_id BIGINT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    edition TEXT NOT NULL CHECK (edition IN ('draft', 'published')),
    token_hash BYTEA NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '720 hours'),
    UNIQUE (document_id, edition)
);

-- Оба пути удаления аккаунта обнуляют owner_id через внешний ключ.
-- Отзыв под той же блокировкой статьи охватывает и ссылку, созданную
-- одновременно с удалением аккаунта.
CREATE FUNCTION revoke_document_links_on_owner_removal() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM document_share_links WHERE document_id = OLD.id;
    RETURN NEW;
END;
$$;

CREATE TRIGGER revoke_document_links_on_owner_removal
    BEFORE UPDATE OF owner_id ON documents
    FOR EACH ROW WHEN (OLD.owner_id IS NOT NULL AND NEW.owner_id IS NULL AND OLD.author_nickname <> '')
    EXECUTE FUNCTION revoke_document_links_on_owner_removal();
