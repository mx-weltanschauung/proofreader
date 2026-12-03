DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM help_meeting_outcomes)
       OR EXISTS (SELECT 1 FROM help_requests WHERE journal_id IS NOT NULL OR meeting_id IS NOT NULL) THEN
        RAISE EXCEPTION 'шаг вниз 000062 потеряет связи просьб с журналами и занятиями';
    END IF;
END $$;

DROP VIEW help_visible_requests, help_available_requests;
CREATE VIEW help_available_requests AS SELECT * FROM help_corpus_available_requests;
CREATE VIEW help_visible_requests AS
SELECT * FROM help_available_requests WHERE moderation_status = 'approved' AND author_withdrawn_at IS NULL;

DROP FUNCTION help_context_path(bigint, bigint);
DROP TABLE help_meeting_outcomes;
ALTER TABLE help_requests
    DROP CONSTRAINT help_single_material,
    DROP COLUMN journal_id,
    DROP COLUMN meeting_id;
ALTER TABLE collection_meetings DROP COLUMN id;
