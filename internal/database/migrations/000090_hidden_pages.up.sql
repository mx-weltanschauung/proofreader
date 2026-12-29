CREATE TABLE page_keys (
    id bigint PRIMARY KEY,
    work_id bigint NOT NULL REFERENCES works(id) ON DELETE CASCADE,
    page_number integer NOT NULL,
    UNIQUE (work_id, page_number),
    UNIQUE (id, work_id, page_number)
);

INSERT INTO page_keys (id, work_id, page_number)
SELECT id, work_id, page_number FROM pages;

CREATE TABLE hidden_pages (LIKE pages INCLUDING DEFAULTS INCLUDING GENERATED INCLUDING CONSTRAINTS);
ALTER TABLE hidden_pages
    ADD PRIMARY KEY (id),
    ADD UNIQUE (work_id, page_number),
    ADD FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE SET NULL;

CREATE INDEX hidden_pages_chapter_idx ON hidden_pages (chapter_id);
CREATE TRIGGER update_hidden_pages_updated_at BEFORE UPDATE ON hidden_pages
FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE pages DROP CONSTRAINT pages_work_id_fkey;
ALTER TABLE pages ADD CONSTRAINT pages_page_key_fkey
    FOREIGN KEY (id, work_id, page_number) REFERENCES page_keys (id, work_id, page_number) ON DELETE CASCADE;
ALTER TABLE hidden_pages ADD CONSTRAINT hidden_pages_page_key_fkey
    FOREIGN KEY (id, work_id, page_number) REFERENCES page_keys (id, work_id, page_number) ON DELETE CASCADE;

-- Keep the existing columns, names and delete behavior of every incoming FK,
-- including the address of a note scan, which does not use a page ID.
DO $$
DECLARE
    fk record;
BEGIN
    FOR fk IN
        SELECT conrelid::regclass AS relation, conname, pg_get_constraintdef(oid) AS definition
        FROM pg_constraint WHERE contype = 'f' AND confrelid = 'pages'::regclass
    LOOP
        EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I, ADD CONSTRAINT %I %s',
            fk.relation, fk.conname, fk.conname,
            replace(fk.definition, 'REFERENCES pages(', 'REFERENCES page_keys('));
    END LOOP;
END $$;

ALTER TABLE closures DROP CONSTRAINT closures_entity_kind_check;
ALTER TABLE closures ADD CHECK (entity_kind IN ('work', 'edition', 'journal', 'chapter', 'page'));
CREATE INDEX closures_page_action_idx ON closures (entity_id, id DESC)
    WHERE entity_kind = 'page' AND scope = 'full';
ALTER TABLE works ADD COLUMN page_visibility_version bigint NOT NULL DEFAULT 0;

CREATE VIEW all_pages AS
    SELECT p.*, false AS hidden FROM pages p
    UNION ALL
    SELECT p.*, true AS hidden FROM hidden_pages p;

CREATE OR REPLACE VIEW closed_pages AS
    SELECT id, work_id, page_number FROM hidden_pages
    UNION ALL
    SELECT p.id, p.work_id, p.page_number
    FROM pages p JOIN closed_works cw ON cw.id = p.work_id;

-- Move the old chapter restrictions before any clients use the new schema.
WITH moved AS (
    DELETE FROM pages p
    WHERE EXISTS (
        SELECT 1 FROM closed_chapters cc
        WHERE cc.work_id = p.work_id AND p.page_number BETWEEN cc.start_page AND cc.end_page
    )
    RETURNING id, work_id, page_number, preview_path, content_markdown, status,
        chapter_id, created_at, updated_at, paragraph_start
)
INSERT INTO hidden_pages (id, work_id, page_number, preview_path, content_markdown, status,
    chapter_id, created_at, updated_at, paragraph_start)
SELECT * FROM moved;

-- Bump once per affected work and statement. A bulk upload must not
-- repeatedly rewrite the same work row.
CREATE FUNCTION bump_page_address_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE works SET page_visibility_version = page_visibility_version + 1
    WHERE id IN (SELECT DISTINCT work_id FROM changed_pages);
    RETURN NULL;
END $$;

CREATE TRIGGER bump_page_address_version AFTER INSERT ON pages
REFERENCING NEW TABLE AS changed_pages FOR EACH STATEMENT EXECUTE FUNCTION bump_page_address_version();
CREATE TRIGGER bump_page_address_version AFTER INSERT ON hidden_pages
REFERENCING NEW TABLE AS changed_pages FOR EACH STATEMENT EXECUTE FUNCTION bump_page_address_version();
CREATE TRIGGER bump_page_address_version AFTER DELETE ON page_keys
REFERENCING OLD TABLE AS changed_pages FOR EACH STATEMENT EXECUTE FUNCTION bump_page_address_version();

CREATE FUNCTION register_page_key() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM id FROM works WHERE id = NEW.work_id FOR NO KEY UPDATE;
    INSERT INTO page_keys (id, work_id, page_number)
    VALUES (NEW.id, NEW.work_id, NEW.page_number)
    ON CONFLICT (id) DO NOTHING;
    PERFORM id FROM page_keys WHERE id = NEW.id FOR UPDATE;
    RETURN NEW;
END $$;

CREATE TRIGGER register_page_key BEFORE INSERT ON pages
FOR EACH ROW EXECUTE FUNCTION register_page_key();
CREATE TRIGGER register_page_key BEFORE INSERT ON hidden_pages
FOR EACH ROW EXECUTE FUNCTION register_page_key();

CREATE FUNCTION keep_page_address() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF (NEW.id, NEW.work_id, NEW.page_number) IS DISTINCT FROM (OLD.id, OLD.work_id, OLD.page_number) THEN
        RAISE EXCEPTION 'Cannot change address of page %', OLD.id USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER keep_page_address BEFORE UPDATE OF id, work_id, page_number ON page_keys
FOR EACH ROW EXECUTE FUNCTION keep_page_address();
CREATE TRIGGER keep_page_address BEFORE UPDATE OF id, work_id, page_number ON pages
FOR EACH ROW EXECUTE FUNCTION keep_page_address();
CREATE TRIGGER keep_page_address BEFORE UPDATE OF id, work_id, page_number ON hidden_pages
FOR EACH ROW EXECUTE FUNCTION keep_page_address();

CREATE FUNCTION check_page_key_contents() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    page_id bigint;
BEGIN
    page_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
    IF EXISTS (SELECT 1 FROM page_keys WHERE id = page_id)
        AND ((EXISTS (SELECT 1 FROM pages WHERE id = page_id)) =
             (EXISTS (SELECT 1 FROM hidden_pages WHERE id = page_id))) THEN
        RAISE EXCEPTION 'Page % must have exactly one content row', page_id USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END $$;

-- Keys are permanent. Deleting a page means deleting its key, except while
-- moving its content between the two tables in one transaction.
CREATE CONSTRAINT TRIGGER check_page_key_contents
AFTER INSERT OR UPDATE ON page_keys DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION check_page_key_contents();
CREATE CONSTRAINT TRIGGER check_page_key_contents
AFTER INSERT OR DELETE ON pages DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION check_page_key_contents();
CREATE CONSTRAINT TRIGGER check_page_key_contents
AFTER INSERT OR DELETE ON hidden_pages DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION check_page_key_contents();

CREATE FUNCTION reconcile_page_visibility(target_work bigint, target_page bigint DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    to_hide bigint[];
    to_show bigint[];
BEGIN
    PERFORM id FROM works WHERE id = target_work FOR NO KEY UPDATE;
    WITH covered AS MATERIALIZED (
        SELECT DISTINCT k.id
        FROM closed_chapters cc
        JOIN page_keys k ON k.work_id = cc.work_id
            AND k.page_number BETWEEN cc.start_page AND cc.end_page
        WHERE cc.work_id = target_work AND (target_page IS NULL OR k.id = target_page)
    )
    SELECT array_agg(id) FILTER (WHERE hidden), array_agg(id) FILTER (WHERE NOT hidden)
    INTO to_hide, to_show
    FROM (
        SELECT k.id, desired.hidden
        FROM page_keys k
        LEFT JOIN covered ON covered.id = k.id
        LEFT JOIN hidden_pages h ON h.id = k.id
        CROSS JOIN LATERAL (
            SELECT coalesce((
                SELECT c.closed FROM closures c
                WHERE c.entity_kind = 'page' AND c.scope = 'full' AND c.entity_id = k.id
                ORDER BY c.id DESC LIMIT 1
            ), false) OR covered.id IS NOT NULL AS hidden
        ) desired
        WHERE k.work_id = target_work AND (target_page IS NULL OR k.id = target_page)
          AND desired.hidden <> (h.id IS NOT NULL)
        ORDER BY k.id FOR UPDATE OF k
    ) changed;

    IF to_hide IS NOT NULL THEN
        WITH moved AS (
            DELETE FROM pages WHERE id = ANY(to_hide)
            RETURNING id, work_id, page_number, preview_path, content_markdown,
                status, chapter_id, created_at, updated_at, paragraph_start
        )
        INSERT INTO hidden_pages (id, work_id, page_number, preview_path, content_markdown,
            status, chapter_id, created_at, updated_at, paragraph_start)
        SELECT * FROM moved;
    END IF;
    IF to_show IS NOT NULL THEN
        WITH moved AS (
            DELETE FROM hidden_pages WHERE id = ANY(to_show)
            RETURNING id, work_id, page_number, preview_path, content_markdown,
                status, chapter_id, created_at, updated_at, paragraph_start
        )
        INSERT INTO pages (id, work_id, page_number, preview_path, content_markdown,
            status, chapter_id, created_at, updated_at, paragraph_start)
        SELECT * FROM moved;
    END IF;
END $$;

CREATE FUNCTION place_page_in_closed_range() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    work bigint;
BEGIN
    FOR work IN
        SELECT DISTINCT p.work_id
        FROM inserted_pages p
        JOIN closed_chapters cc ON cc.work_id = p.work_id
            AND p.page_number BETWEEN cc.start_page AND cc.end_page
        ORDER BY p.work_id
    LOOP
        PERFORM reconcile_page_visibility(work);
    END LOOP;
    RETURN NULL;
END $$;
CREATE TRIGGER place_page_in_closed_range AFTER INSERT ON pages
REFERENCING NEW TABLE AS inserted_pages FOR EACH STATEMENT EXECUTE FUNCTION place_page_in_closed_range();

CREATE FUNCTION reconcile_inserted_chapter_pages() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    work bigint;
BEGIN
    FOR work IN
        SELECT DISTINCT cc.work_id FROM closed_chapters cc
        JOIN changed_chapters c ON c.id = cc.id ORDER BY cc.work_id
    LOOP
        PERFORM reconcile_page_visibility(work);
    END LOOP;
    RETURN NULL;
END $$;
CREATE TRIGGER reconcile_inserted_chapter_pages AFTER INSERT ON chapters
REFERENCING NEW TABLE AS changed_chapters FOR EACH STATEMENT
EXECUTE FUNCTION reconcile_inserted_chapter_pages();

CREATE FUNCTION reconcile_chapter_pages() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    work bigint;
BEGIN
    FOR work IN
        WITH RECURSIVE subtree AS (
            SELECT current_chapter.id, current_chapter.work_id
            FROM changed_chapters current_chapter JOIN former_chapters previous_chapter USING (id)
            WHERE current_chapter.closed IS DISTINCT FROM previous_chapter.closed
            UNION
            SELECT c.id, c.work_id FROM chapters c JOIN subtree s ON c.parent_id = s.id
        )
        SELECT DISTINCT work_id FROM subtree ORDER BY work_id
    LOOP
        PERFORM reconcile_page_visibility(work);
    END LOOP;
    RETURN NULL;
END $$;
CREATE TRIGGER reconcile_chapter_pages AFTER UPDATE ON chapters
REFERENCING OLD TABLE AS former_chapters NEW TABLE AS changed_chapters FOR EACH STATEMENT
EXECUTE FUNCTION reconcile_chapter_pages();

ANALYZE page_keys;
ANALYZE hidden_pages;
