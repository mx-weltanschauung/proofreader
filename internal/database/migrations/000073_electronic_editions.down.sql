DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM electronic_drafts) OR EXISTS (SELECT 1 FROM works WHERE electronic) THEN
        RAISE EXCEPTION 'Cannot roll back electronic editions while drafts or electronic works exist';
    END IF;
END $$;

DROP TABLE electronic_draft_publications;
DROP TABLE electronic_drafts;
ALTER TABLE works DROP CONSTRAINT works_electronic_source_check, DROP COLUMN electronic;
