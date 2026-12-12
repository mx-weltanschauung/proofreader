DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM compositions) THEN
        RAISE EXCEPTION 'Cannot remove compositions while cards exist';
    END IF;
END;
$$;

DROP TRIGGER composition_publication_deleted ON composition_publications;
DROP FUNCTION composition_publication_deleted();
DROP TABLE composition_publications;
DROP TABLE composition_authors;
DROP TABLE compositions;
