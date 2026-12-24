CREATE TABLE document_concept_index_links (
    document_concept_id BIGINT REFERENCES document_concepts(id) ON DELETE CASCADE,
    index_concept_id BIGINT REFERENCES index_concepts(id) ON DELETE CASCADE,
    PRIMARY KEY (document_concept_id, index_concept_id)
);
CREATE INDEX document_concept_index_links_index_idx
    ON document_concept_index_links (index_concept_id, document_concept_id);
