CREATE TABLE document_sections (
    id BIGSERIAL PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    title_key TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE document_concepts (
    id BIGSERIAL PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    title_key TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL
);

CREATE TABLE document_catalog_state (
    document_id BIGINT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
    published_version BIGINT NOT NULL DEFAULT 0 CHECK (published_version >= 0),
    draft_version BIGINT NOT NULL DEFAULT 0 CHECK (draft_version >= 0),
    draft_text_version TEXT,
    draft_base_published_version BIGINT CHECK (draft_base_published_version >= 0),
    CHECK ((draft_text_version IS NULL) = (draft_base_published_version IS NULL))
);

CREATE TABLE document_section_memberships (
    document_id BIGINT REFERENCES documents(id) ON DELETE CASCADE,
    edition TEXT CHECK (edition IN ('draft', 'published')),
    section_id BIGINT REFERENCES document_sections(id),
    PRIMARY KEY (document_id, edition, section_id)
);
CREATE INDEX document_section_memberships_section_idx
    ON document_section_memberships (section_id, edition, document_id);

CREATE TABLE document_concept_assignments (
    document_id BIGINT REFERENCES documents(id) ON DELETE CASCADE,
    edition TEXT CHECK (edition IN ('draft', 'published')),
    concept_id BIGINT REFERENCES document_concepts(id),
    is_primary BOOLEAN NOT NULL DEFAULT false,
    position INTEGER NOT NULL DEFAULT 0,
    question TEXT NOT NULL DEFAULT '',
    heading_id TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (document_id, edition, concept_id)
);
CREATE INDEX document_concept_assignments_concept_idx
    ON document_concept_assignments (concept_id, edition, document_id);
CREATE UNIQUE INDEX document_concept_assignments_primary_idx
    ON document_concept_assignments (document_id, edition) WHERE is_primary;
