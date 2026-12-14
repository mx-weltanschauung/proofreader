DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM compositions c
        WHERE state <> 'linked'
           OR (written_date,first_published_date,original_language,original_title,reference,description)
              <> ('','','','','','')
           OR NOT EXISTS (SELECT 1 FROM composition_publications p WHERE p.composition_id=c.id)
    ) OR EXISTS (SELECT 1 FROM composition_titles)
      OR EXISTS (SELECT 1 FROM composition_version_sources)
      OR EXISTS (
        SELECT 1 FROM composition_versions v
        WHERE v.in_house OR v.edition_label <> '' OR NOT v.inherited_metadata
           OR NOT EXISTS (
               SELECT 1 FROM composition_publications p
               WHERE p.version_id=v.id AND p.chapter_id=v.inherited_chapter_id
                 AND (p.checked_title,p.language,p.kind)=(v.title,v.language,v.kind)
                 AND (SELECT count(*) FROM composition_publications q WHERE q.version_id=v.id)=1
                 AND NOT EXISTS (
                     SELECT 1 FROM composition_version_contributors a WHERE a.version_id=v.id
                       AND (a.person_id IS NOT NULL OR a.role<>'translator' OR a.printed<>p.translator OR a.position<>1)
                 )
                 AND (btrim(p.translator)='' OR EXISTS (
                     SELECT 1 FROM composition_version_contributors a WHERE a.version_id=v.id
                 ))
           )
      ) THEN
        RAISE EXCEPTION 'Cannot remove composition versions while cards contain new data';
    END IF;
END;
$$;

DROP TABLE composition_version_sources;
ALTER TABLE composition_publications DROP COLUMN version_id;
DROP TABLE composition_version_contributors, composition_versions, composition_titles;
ALTER TABLE compositions DROP COLUMN state, DROP COLUMN written_date, DROP COLUMN first_published_date,
    DROP COLUMN original_language, DROP COLUMN original_title, DROP COLUMN reference, DROP COLUMN description;

CREATE OR REPLACE FUNCTION composition_publication_deleted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE compositions SET revision = revision + 1 WHERE id = OLD.composition_id;
    IF FOUND THEN
        DELETE FROM compositions WHERE id = OLD.composition_id
          AND NOT EXISTS (SELECT 1 FROM composition_publications WHERE composition_id = OLD.composition_id);
    END IF;
    RETURN NULL;
END;
$$;
