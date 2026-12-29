BEGIN;

-- Take the same locks for installation and for an explicit rebuild.
LOCK TABLE works, chapters, pages IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE work_page_status_counts (
    work_id bigint NOT NULL REFERENCES works(id) ON DELETE CASCADE,
    status page_status NOT NULL,
    cnt bigint NOT NULL CHECK (cnt >= 0),
    PRIMARY KEY (work_id, status)
);

CREATE FUNCTION count_work_shelf_pages() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    deltas work_page_status_counts[];
    change work_page_status_counts;
BEGIN
    IF TG_OP = 'INSERT' THEN
        deltas := ARRAY(
            SELECT ROW(work_id, status, count(*))::work_page_status_counts
            FROM new_pages GROUP BY work_id, status
        );
    ELSIF TG_OP = 'DELETE' THEN
        deltas := ARRAY(
            SELECT ROW(work_id, status, -count(*))::work_page_status_counts
            FROM old_pages GROUP BY work_id, status
        );
    ELSE
        deltas := ARRAY(
            SELECT ROW(n.work_id, d.status, sum(d.delta))::work_page_status_counts
            FROM new_pages n JOIN old_pages o USING (id)
            CROSS JOIN LATERAL (VALUES (n.status, 1), (o.status, -1)) d(status, delta)
            WHERE n.status <> o.status
            GROUP BY n.work_id, d.status
            HAVING sum(d.delta) <> 0
        );
    END IF;

    IF cardinality(deltas) = 0 THEN
        RETURN NULL;
    END IF;

    -- Lock counter keys in the same order, including for opposite status
    -- changes. Skip a work that is already being deleted by this transaction.
    FOR change IN
        SELECT d.* FROM unnest(deltas) d JOIN works w ON w.id = d.work_id
        ORDER BY d.work_id, d.status
    LOOP
        IF change.cnt > 0 THEN
            INSERT INTO work_page_status_counts AS c (work_id, status, cnt)
            VALUES (change.work_id, change.status, change.cnt)
            ON CONFLICT (work_id, status) DO UPDATE SET cnt = c.cnt + excluded.cnt;
        ELSE
            UPDATE work_page_status_counts c SET cnt = c.cnt + change.cnt
            WHERE c.work_id = change.work_id AND c.status = change.status;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'Missing shelf page counter for work %, status %', change.work_id, change.status;
            END IF;
        END IF;
    END LOOP;
    RETURN NULL;
END $$;

-- The INSERT trigger sorts before place_page_in_closed_range, which can move
-- the newly counted pages to hidden_pages and fire the DELETE trigger.
CREATE TRIGGER count_work_shelf_pages_insert AFTER INSERT ON pages
REFERENCING NEW TABLE AS new_pages FOR EACH STATEMENT EXECUTE FUNCTION count_work_shelf_pages();
CREATE TRIGGER count_work_shelf_pages_delete AFTER DELETE ON pages
REFERENCING OLD TABLE AS old_pages FOR EACH STATEMENT EXECUTE FUNCTION count_work_shelf_pages();
CREATE TRIGGER count_work_shelf_pages_update AFTER UPDATE ON pages
REFERENCING OLD TABLE AS old_pages NEW TABLE AS new_pages FOR EACH STATEMENT
EXECUTE FUNCTION count_work_shelf_pages();

CREATE FUNCTION clear_work_shelf_page_counts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM work_page_status_counts;
    RETURN NULL;
END $$;

CREATE TRIGGER clear_work_shelf_page_counts AFTER TRUNCATE ON pages
FOR EACH STATEMENT EXECUTE FUNCTION clear_work_shelf_page_counts();

CREATE TABLE work_chapter_stats (
    work_id bigint PRIMARY KEY REFERENCES works(id) ON DELETE CASCADE,
    chapters_total integer NOT NULL DEFAULT 0 CHECK (chapters_total >= 0),
    body_pages bigint NOT NULL DEFAULT 0
);

CREATE INDEX chapters_shelf_top_idx
    ON chapters (work_id, (end_page - start_page + 1) DESC, title)
    WHERE parent_id IS NULL AND NOT is_apparatus;

CREATE FUNCTION calculate_work_chapter_stats(target_work bigint)
RETURNS TABLE (work_id bigint, chapters_total integer, body_pages bigint)
LANGUAGE sql STABLE AS $$
    WITH totals AS (
        SELECT c.work_id, count(*)::integer AS chapters_total,
               sum(c.end_page - c.start_page + 1) FILTER (WHERE NOT c.is_apparatus) AS body_pages
        FROM chapters c
        WHERE c.parent_id IS NULL AND (target_work IS NULL OR c.work_id = target_work)
        GROUP BY c.work_id
    )
    SELECT w.id, coalesce(t.chapters_total, 0), coalesce(t.body_pages, 0)
    FROM works w LEFT JOIN totals t ON t.work_id = w.id
    WHERE target_work IS NULL OR w.id = target_work
$$;

CREATE FUNCTION init_work_chapter_stats() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO work_chapter_stats (work_id) SELECT id FROM new_works;
    RETURN NULL;
END $$;

CREATE TRIGGER init_work_chapter_stats AFTER INSERT ON works
REFERENCING NEW TABLE AS new_works FOR EACH STATEMENT EXECUTE FUNCTION init_work_chapter_stats();

CREATE FUNCTION count_work_shelf_chapters() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    deltas work_chapter_stats[];
    change work_chapter_stats;
BEGIN
    IF TG_OP = 'INSERT' THEN
        deltas := ARRAY(
            SELECT ROW(work_id, count(*),
                coalesce(sum(end_page - start_page + 1) FILTER (WHERE NOT is_apparatus), 0)
            )::work_chapter_stats
            FROM new_chapters WHERE parent_id IS NULL GROUP BY work_id ORDER BY work_id
        );
    ELSIF TG_OP = 'DELETE' THEN
        deltas := ARRAY(
            SELECT ROW(work_id, -count(*),
                -coalesce(sum(end_page - start_page + 1) FILTER (WHERE NOT is_apparatus), 0)
            )::work_chapter_stats
            FROM old_chapters WHERE parent_id IS NULL GROUP BY work_id ORDER BY work_id
        );
    ELSE
        deltas := ARRAY(
            SELECT ROW(work_id, sum(chapters), sum(body_pages))::work_chapter_stats
            FROM (
                SELECT work_id, 1 AS chapters,
                       CASE WHEN is_apparatus THEN 0 ELSE end_page - start_page + 1 END AS body_pages
                FROM new_chapters WHERE parent_id IS NULL
                UNION ALL
                SELECT work_id, -1,
                       CASE WHEN is_apparatus THEN 0 ELSE -(end_page - start_page + 1)::bigint END
                FROM old_chapters WHERE parent_id IS NULL
            ) changed
            GROUP BY work_id
            HAVING sum(chapters) <> 0 OR sum(body_pages) <> 0
            ORDER BY work_id
        );
    END IF;

    -- Apply deltas in work ID order. PostgreSQL re-evaluates the sum
    -- after waiting for a concurrent writer of the same counters.
    FOREACH change IN ARRAY deltas
    LOOP
        UPDATE work_chapter_stats c SET chapters_total = c.chapters_total + change.chapters_total,
            body_pages = c.body_pages + change.body_pages
        WHERE c.work_id = change.work_id
            AND EXISTS (SELECT FROM works w WHERE w.id = change.work_id);
        IF NOT FOUND AND EXISTS (SELECT FROM works w WHERE w.id = change.work_id) THEN
            RAISE EXCEPTION 'Missing shelf chapter counter for work %', change.work_id;
        END IF;
    END LOOP;
    RETURN NULL;
END $$;

CREATE TRIGGER update_work_shelf_chapters_insert AFTER INSERT ON chapters
REFERENCING NEW TABLE AS new_chapters FOR EACH STATEMENT EXECUTE FUNCTION count_work_shelf_chapters();
CREATE TRIGGER update_work_shelf_chapters_delete AFTER DELETE ON chapters
REFERENCING OLD TABLE AS old_chapters FOR EACH STATEMENT EXECUTE FUNCTION count_work_shelf_chapters();
CREATE TRIGGER update_work_shelf_chapters_update AFTER UPDATE ON chapters
REFERENCING OLD TABLE AS old_chapters NEW TABLE AS new_chapters FOR EACH STATEMENT
EXECUTE FUNCTION count_work_shelf_chapters();

CREATE FUNCTION clear_work_chapter_stats() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE work_chapter_stats SET chapters_total = 0, body_pages = 0
    WHERE chapters_total <> 0 OR body_pages <> 0;
    RETURN NULL;
END $$;

CREATE TRIGGER clear_work_chapter_stats AFTER TRUNCATE ON chapters
FOR EACH STATEMENT EXECUTE FUNCTION clear_work_chapter_stats();

-- Call without an argument for the whole corpus. Zero page counts are allowed.
CREATE FUNCTION work_shelf_stats_mismatches(target_work bigint DEFAULT NULL)
RETURNS TABLE (work_id bigint, source text) LANGUAGE sql STABLE AS $$
    WITH expected_pages AS (
        SELECT p.work_id, p.status, count(*) AS cnt
        FROM pages p WHERE target_work IS NULL OR p.work_id = target_work
        GROUP BY p.work_id, p.status
    ),
    stored_pages AS (
        SELECT p.* FROM work_page_status_counts p
        WHERE p.cnt > 0 AND (target_work IS NULL OR p.work_id = target_work)
    ),
    expected_chapters AS (
        SELECT * FROM calculate_work_chapter_stats(target_work)
    ),
    stored_chapters AS (
        SELECT c.* FROM work_chapter_stats c WHERE target_work IS NULL OR c.work_id = target_work
    )
    SELECT coalesce(e.work_id, s.work_id), 'pages'::text
    FROM expected_pages e FULL JOIN stored_pages s USING (work_id, status)
    WHERE e.cnt IS DISTINCT FROM s.cnt
    UNION
    SELECT coalesce(e.work_id, s.work_id), 'chapters'::text
    FROM expected_chapters e FULL JOIN stored_chapters s USING (work_id)
    WHERE (e.chapters_total, e.body_pages) IS DISTINCT FROM (s.chapters_total, s.body_pages)
$$;

CREATE FUNCTION rebuild_work_shelf_stats(target_work bigint DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    LOCK TABLE works, chapters, pages IN SHARE ROW EXCLUSIVE MODE;

    DELETE FROM work_page_status_counts p WHERE target_work IS NULL OR p.work_id = target_work;
    INSERT INTO work_page_status_counts (work_id, status, cnt)
    SELECT p.work_id, p.status, count(*)
    FROM pages p WHERE target_work IS NULL OR p.work_id = target_work
    GROUP BY p.work_id, p.status;

    INSERT INTO work_chapter_stats (work_id, chapters_total, body_pages)
    SELECT * FROM calculate_work_chapter_stats(target_work)
    ON CONFLICT (work_id) DO UPDATE
    SET chapters_total = excluded.chapters_total, body_pages = excluded.body_pages;

    IF EXISTS (SELECT FROM work_shelf_stats_mismatches(target_work)) THEN
        RAISE EXCEPTION 'Shelf statistics differ from their source rows';
    END IF;
END $$;

SELECT rebuild_work_shelf_stats();

COMMIT;
