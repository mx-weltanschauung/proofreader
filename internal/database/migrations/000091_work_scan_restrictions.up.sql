-- Partial restrictions need an administrative decision on the old version.
-- Never turn a restriction on a chapter into a ban on the whole original.
DO $$
DECLARE
    affected text;
BEGIN
    SELECT string_agg(id::text, ', ' ORDER BY id) INTO affected
    FROM (
        SELECT DISTINCT work_id AS id
        FROM scans_hidden_chapters c
        WHERE NOT EXISTS (SELECT 1 FROM scans_hidden_works w WHERE w.id = c.work_id)
    ) partial;
    IF affected IS NOT NULL THEN
        RAISE EXCEPTION 'Resolve partial scan restrictions before upgrading. Work IDs: %', affected;
    END IF;
END $$;

-- Existing work restrictions become independent. The former edition and
-- journal flags identify imports that need review after the transition.
WITH materialized AS (
    UPDATE works w SET scans_hidden = true
    FROM scans_hidden_works restricted
    WHERE w.id = restricted.id AND NOT w.scans_hidden
    RETURNING w.id, w.title
)
INSERT INTO closures (entity_kind, scope, entity_id, title_snapshot, closed, reason, actor_name)
SELECT 'work', 'scans', id, title, true, 'Перенос действующего ограничения на работу', 'Миграция 000091'
FROM materialized;

ALTER TABLE editions RENAME COLUMN scans_hidden TO legacy_scan_review;
ALTER TABLE journals RENAME COLUMN scans_hidden TO legacy_scan_review;

CREATE OR REPLACE FUNCTION work_scans_hidden_by(work_id bigint) RETURNS text
LANGUAGE sql STABLE AS $$
    SELECT CASE WHEN EXISTS (SELECT 1 FROM works w WHERE w.id = work_id AND w.scans_hidden)
                THEN 'work' ELSE '' END
$$;

CREATE OR REPLACE VIEW scans_hidden_works AS
    SELECT id FROM works WHERE scans_hidden;

-- The manual proofreading views consult these names. Every chapter now
-- follows the scan setting of its own work.
CREATE OR REPLACE VIEW scans_hidden_chapters AS
    SELECT id, work_id, start_page, end_page FROM chapters WHERE false;
