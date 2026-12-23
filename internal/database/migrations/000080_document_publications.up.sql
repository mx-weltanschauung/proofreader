ALTER TABLE documents
    ADD COLUMN draft_revision bigint NOT NULL DEFAULT 0,
    ADD COLUMN create_new_version boolean NOT NULL DEFAULT true,
    ADD COLUMN draft_change_note varchar(300),
    ADD COLUMN version_no bigint NOT NULL DEFAULT 0,
    ADD COLUMN history_from_version bigint NOT NULL DEFAULT 0;

CREATE TABLE document_publications (
    document_id bigint NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    version_no bigint NOT NULL CHECK (version_no > 0),
    publication_revision bigint NOT NULL,
    first_published_at timestamptz NOT NULL,
    published_at timestamptz NOT NULL,
    title text NOT NULL,
    markdown_content text NOT NULL,
    change_note varchar(300),
    PRIMARY KEY (document_id, version_no)
);

ALTER TABLE document_cuts ADD CONSTRAINT document_cuts_document_id_id_key UNIQUE (document_id, id);

CREATE TABLE document_publication_cuts (
    document_id bigint NOT NULL,
    version_no bigint NOT NULL,
    cut_id bigint NOT NULL,
    PRIMARY KEY (document_id, version_no, cut_id),
    FOREIGN KEY (document_id, version_no) REFERENCES document_publications ON DELETE CASCADE,
    FOREIGN KEY (document_id, cut_id) REFERENCES document_cuts(document_id, id) ON DELETE NO ACTION
);
CREATE INDEX document_publication_cuts_by_cut ON document_publication_cuts (document_id, cut_id);

-- Используется и при переносе, и при последующих публикациях. Как и в
-- разборе плейсхолдеров для рендера, тег должен стоять отдельным абзацем.
CREATE FUNCTION document_cut_placeholder_ids(body text) RETURNS SETOF bigint
LANGUAGE sql IMMUTABLE STRICT AS $$
    WITH lines AS (
        SELECT CASE WHEN right(line, 1) = chr(13) THEN left(line, -1) ELSE line END AS line,
               lag(line, 1, '') OVER (ORDER BY n) AS previous,
               lead(line, 1, '') OVER (ORDER BY n) AS following
        FROM unnest(string_to_array(body, chr(10))) WITH ORDINALITY AS l(line, n)
    ), tags AS (
        SELECT (regexp_match(line, '^[\t ]*<cut[\t\f\r ]+id="([0-9]+)"[\t\f\r ]*/?>[\t ]*$'))[1] AS id
        FROM lines
        WHERE btrim(previous, U&'\0009\000A\000B\000C\000D\0020\0085\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000') = ''
          AND btrim(following, U&'\0009\000A\000B\000C\000D\0020\0085\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000') = ''
    ), normalized AS (
        SELECT coalesce(nullif(ltrim(id, '0'), ''), '0') AS id FROM tags WHERE id IS NOT NULL
    )
    SELECT DISTINCT CASE WHEN length(id) < 19 OR (length(id) = 19 AND id COLLATE "C" <= '9223372036854775807')
                         THEN id::bigint END
    FROM normalized;
$$;

UPDATE documents SET version_no = 1, history_from_version = 1 WHERE published_at IS NOT NULL;
INSERT INTO document_publications
    (document_id, version_no, publication_revision, first_published_at, published_at, title, markdown_content)
SELECT id, version_no, publication_revision, published_at, published_at, published_title, published_markdown
FROM documents WHERE published_at IS NOT NULL;

INSERT INTO document_publication_cuts (document_id, version_no, cut_id)
SELECT p.document_id, p.version_no, c.id
FROM document_publications p
CROSS JOIN LATERAL document_cut_placeholder_ids(p.markdown_content) AS ref(id)
JOIN document_cuts c ON c.document_id = p.document_id AND c.id = ref.id;
