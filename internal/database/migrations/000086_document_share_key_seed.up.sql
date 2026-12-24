ALTER TABLE document_share_links
    ADD COLUMN key_seed BYTEA CHECK (octet_length(key_seed) = 32);
