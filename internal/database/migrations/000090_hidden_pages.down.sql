-- A server on the previous schema cannot read or enforce manual page
-- restrictions. Restore a verified pre-upgrade backup if rollback is needed.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM hidden_pages)
        OR EXISTS (SELECT 1 FROM closures WHERE entity_kind = 'page') THEN
        RAISE EXCEPTION 'Cannot remove hidden page storage while hidden pages or page closure history exist';
    END IF;
END $$;

DROP TRIGGER reconcile_chapter_pages ON chapters;
DROP FUNCTION reconcile_chapter_pages();
DROP TRIGGER reconcile_inserted_chapter_pages ON chapters;
DROP FUNCTION reconcile_inserted_chapter_pages();
DROP TRIGGER place_page_in_closed_range ON pages;
DROP FUNCTION place_page_in_closed_range();
DROP FUNCTION reconcile_page_visibility(bigint, bigint);

CREATE OR REPLACE VIEW closed_pages AS
    SELECT p.id, p.work_id, p.page_number
    FROM pages p JOIN closed_works cw ON cw.id = p.work_id
    UNION
    SELECT p.id, p.work_id, p.page_number
    FROM closed_chapters cc
    JOIN pages p ON p.work_id = cc.work_id
                AND p.page_number BETWEEN cc.start_page AND cc.end_page;

DROP VIEW all_pages;
DROP TABLE hidden_pages;
DROP TRIGGER keep_page_address ON pages;
DROP TRIGGER keep_page_address ON page_keys;
DROP FUNCTION keep_page_address();
DROP TRIGGER check_page_key_contents ON pages;
DROP TRIGGER check_page_key_contents ON page_keys;
DROP FUNCTION check_page_key_contents();
DROP TRIGGER register_page_key ON pages;
DROP FUNCTION register_page_key();

ALTER TABLE pages DROP CONSTRAINT pages_page_key_fkey;
ALTER TABLE pages ADD CONSTRAINT pages_work_id_fkey
    FOREIGN KEY (work_id) REFERENCES works(id) ON DELETE CASCADE;

DO $$
DECLARE
    fk record;
BEGIN
    FOR fk IN
        SELECT conrelid::regclass AS relation, conname, pg_get_constraintdef(oid) AS definition
        FROM pg_constraint WHERE contype = 'f' AND confrelid = 'page_keys'::regclass
    LOOP
        EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I, ADD CONSTRAINT %I %s',
            fk.relation, fk.conname, fk.conname,
            replace(fk.definition, 'REFERENCES page_keys(', 'REFERENCES pages('));
    END LOOP;
END $$;

DROP TABLE page_keys;
DROP TRIGGER bump_page_address_version ON pages;
DROP FUNCTION bump_page_address_version();
ALTER TABLE works DROP COLUMN page_visibility_version;
DROP INDEX closures_page_action_idx;
ALTER TABLE closures DROP CONSTRAINT closures_entity_kind_check;
ALTER TABLE closures ADD CHECK (entity_kind IN ('work', 'edition', 'journal', 'chapter'));
