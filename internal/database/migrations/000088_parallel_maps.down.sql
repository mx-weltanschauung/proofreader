DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM parallel_maps) THEN
        RAISE EXCEPTION 'parallel_maps still contains published maps';
    END IF;
END $$;

DROP TABLE parallel_maps;
ALTER TABLE composition_publications DROP CONSTRAINT composition_publications_pair_key;
