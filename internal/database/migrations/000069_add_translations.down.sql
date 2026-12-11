DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM translations) THEN
        RAISE EXCEPTION 'Cannot remove translation tables while they contain translations';
    END IF;
END $$;

DROP TABLE translation_chapter_titles, translation_page_versions, translation_pages, translation_alignments, translations;
