DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM release_notes) THEN
        RAISE EXCEPTION 'release_notes still contains published notes';
    END IF;
END $$;

DROP TABLE release_notes;
