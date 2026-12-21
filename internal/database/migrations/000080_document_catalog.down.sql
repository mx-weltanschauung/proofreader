LOCK TABLE document_sections, document_concepts, document_catalog_state,
    document_section_memberships, document_concept_assignments IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (SELECT FROM document_sections)
       OR EXISTS (SELECT FROM document_concepts)
       OR EXISTS (SELECT FROM document_catalog_state)
       OR EXISTS (SELECT FROM document_section_memberships)
       OR EXISTS (SELECT FROM document_concept_assignments) THEN
        RAISE EXCEPTION 'document catalog still contains editorial data';
    END IF;
END $$;

DROP TABLE document_concept_assignments, document_section_memberships,
    document_catalog_state, document_concepts, document_sections;
