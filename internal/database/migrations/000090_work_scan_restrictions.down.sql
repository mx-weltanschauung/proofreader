DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM closures WHERE scope = 'scans')
        OR EXISTS (SELECT 1 FROM works WHERE scans_hidden)
        OR EXISTS (SELECT 1 FROM editions WHERE legacy_scan_review)
        OR EXISTS (SELECT 1 FROM journals WHERE legacy_scan_review)
        OR EXISTS (SELECT 1 FROM chapters WHERE scans_hidden) THEN
        RAISE EXCEPTION 'Restore a pre-upgrade backup to roll back active or historical scan restrictions';
    END IF;
END $$;

ALTER TABLE editions RENAME COLUMN legacy_scan_review TO scans_hidden;
ALTER TABLE journals RENAME COLUMN legacy_scan_review TO scans_hidden;

CREATE OR REPLACE FUNCTION work_scans_hidden_by(work_id bigint) RETURNS text
LANGUAGE sql STABLE AS $$
    WITH RECURSIVE ancestors AS (
        SELECT w.id, w.parent_work_id, w.edition_id, w.scans_hidden,
               0 AS depth, ARRAY[w.id] AS seen
        FROM works w WHERE w.id = work_id
        UNION ALL
        SELECT p.id, p.parent_work_id, p.edition_id, p.scans_hidden,
               a.depth + 1, a.seen || p.id
        FROM works p JOIN ancestors a ON p.id = a.parent_work_id
        WHERE NOT p.id = ANY(a.seen)
    )
    SELECT CASE
        WHEN EXISTS (SELECT 1 FROM ancestors WHERE depth = 0 AND scans_hidden) THEN 'work'
        WHEN EXISTS (
            SELECT 1 FROM ancestors a WHERE a.depth > 0 AND (
                a.scans_hidden
                OR EXISTS (SELECT 1 FROM editions e WHERE e.id = a.edition_id AND e.scans_hidden)
                OR EXISTS (SELECT 1 FROM journal_issues ji JOIN journals j ON j.id = ji.journal_id
                           WHERE ji.work_id = a.id AND j.scans_hidden)
            )
        ) THEN 'parent'
        WHEN EXISTS (SELECT 1 FROM ancestors a JOIN editions e ON e.id = a.edition_id
                     WHERE a.depth = 0 AND e.scans_hidden) THEN 'edition'
        WHEN EXISTS (SELECT 1 FROM ancestors a JOIN journal_issues ji ON ji.work_id = a.id
                     JOIN journals j ON j.id = ji.journal_id
                     WHERE a.depth = 0 AND j.scans_hidden) THEN 'journal'
        ELSE ''
    END
$$;

CREATE OR REPLACE VIEW scans_hidden_works AS
    WITH RECURSIVE hidden(id) AS (
        SELECT w.id FROM works w
        WHERE w.scans_hidden
           OR EXISTS (SELECT 1 FROM editions e WHERE e.id = w.edition_id AND e.scans_hidden)
           OR EXISTS (SELECT 1 FROM journal_issues ji JOIN journals j ON j.id = ji.journal_id
                      WHERE ji.work_id = w.id AND j.scans_hidden)
        UNION
        SELECT w.id FROM works w JOIN hidden h ON w.parent_work_id = h.id
    )
    SELECT id FROM hidden;

CREATE OR REPLACE VIEW scans_hidden_chapters AS
    WITH RECURSIVE t AS (
        SELECT c.id, c.work_id, c.start_page, c.end_page
        FROM chapters c WHERE c.scans_hidden
        UNION
        SELECT c.id, c.work_id, c.start_page, c.end_page
        FROM chapters c JOIN t ON c.parent_id = t.id
    )
    SELECT id, work_id, start_page, end_page FROM t;
