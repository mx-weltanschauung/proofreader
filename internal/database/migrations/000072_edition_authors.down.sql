DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM edition_authors) THEN
        RAISE EXCEPTION 'Cannot remove edition authors while links exist';
    END IF;
END $$;
DROP TABLE edition_authors;
