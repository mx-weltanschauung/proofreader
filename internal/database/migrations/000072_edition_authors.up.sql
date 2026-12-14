CREATE TABLE edition_authors (
    edition_id bigint NOT NULL REFERENCES editions(id) ON DELETE CASCADE,
    person_id bigint NOT NULL REFERENCES persons(id),
    position integer NOT NULL CHECK (position > 0),
    PRIMARY KEY (edition_id, person_id),
    UNIQUE (edition_id, position)
);
CREATE INDEX edition_authors_person_idx ON edition_authors (person_id, edition_id);
