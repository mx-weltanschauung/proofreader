BEGIN;

CREATE TABLE shelf_revision_changes (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY
);

CREATE TABLE shelf_revision_checkpoint (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    folded bigint NOT NULL DEFAULT 0
);
INSERT INTO shelf_revision_checkpoint DEFAULT VALUES;

-- A single MVCC snapshot sees both parts of the sum. A late commit adds to
-- COUNT even if its sequence number is smaller than every visible number.
CREATE VIEW shelf_revision AS
SELECT folded + (SELECT count(*) FROM shelf_revision_changes) AS revision
FROM shelf_revision_checkpoint;

CREATE FUNCTION mark_shelf_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    INSERT INTO public.shelf_revision_changes DEFAULT VALUES;
    RETURN NULL;
END $$;

DO $$
DECLARE
    source_table text;
BEGIN
    -- Pages affect the shelf through the existing counters and visibility
    -- triggers. A text-only page edit can leave the revision unchanged.
    FOREACH source_table IN ARRAY ARRAY[
        'editions', 'edition_authors', 'persons', 'works', 'chapters',
        'work_page_status_counts', 'work_chapter_stats',
        'compositions', 'composition_publications', 'composition_authors',
        'journals', 'journal_issues', 'event_organizations', 'event_kinds',
        'events', 'event_sections', 'event_entries', 'event_targets'
    ] LOOP
        EXECUTE format('CREATE TRIGGER mark_shelf_revision
            AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.%I
            FOR EACH STATEMENT EXECUTE FUNCTION mark_shelf_revision()', source_table);
    END LOOP;
END $$;

-- Run in a separate, short maintenance transaction. Only concurrent folds
-- lock the checkpoint. Writers always insert new keys.
CREATE FUNCTION fold_shelf_revision() RETURNS bigint
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    moved bigint;
BEGIN
    PERFORM 1 FROM public.shelf_revision_checkpoint WHERE singleton FOR NO KEY UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Missing shelf revision checkpoint';
    END IF;

    WITH batch AS (
        SELECT id FROM public.shelf_revision_changes ORDER BY id LIMIT 10000
    ), removed AS (
        DELETE FROM public.shelf_revision_changes c USING batch WHERE c.id = batch.id RETURNING 1
    )
    SELECT count(*) INTO moved FROM removed;

    IF moved > 0 THEN
        UPDATE public.shelf_revision_checkpoint SET folded = folded + moved WHERE singleton;
    END IF;
    RETURN moved;
END $$;

REVOKE EXECUTE ON FUNCTION mark_shelf_revision() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION fold_shelf_revision() FROM PUBLIC;

COMMIT;
