ALTER TABLE composition_publications
    ADD CONSTRAINT composition_publications_pair_key UNIQUE (composition_id, chapter_id);

CREATE TABLE parallel_maps (
    composition_id bigint NOT NULL,
    chapter_a bigint NOT NULL,
    chapter_b bigint NOT NULL CHECK (chapter_a < chapter_b),
    revision bigint NOT NULL CHECK (revision > 0),
    entries jsonb NOT NULL CHECK (
        jsonb_typeof(entries) = 'object'
        AND entries ?& ARRAY['points','gaps','start','end']
        AND jsonb_typeof(entries->'points') = 'array'
        AND jsonb_typeof(entries->'gaps') = 'array'
        AND jsonb_typeof(entries->'start') IN ('object','null')
        AND jsonb_typeof(entries->'end') IN ('object','null')
    ),
    work_a bigint NOT NULL CHECK (work_a > 0),
    start_a integer NOT NULL,
    end_a integer NOT NULL CHECK (end_a >= start_a),
    work_b bigint NOT NULL CHECK (work_b > 0),
    start_b integer NOT NULL,
    end_b integer NOT NULL CHECK (end_b >= start_b),
    updated_by bigint REFERENCES users(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (composition_id, chapter_a, chapter_b),
    FOREIGN KEY (composition_id, chapter_a)
        REFERENCES composition_publications(composition_id, chapter_id) ON DELETE CASCADE,
    FOREIGN KEY (composition_id, chapter_b)
        REFERENCES composition_publications(composition_id, chapter_id) ON DELETE CASCADE
);

CREATE INDEX parallel_maps_member_b_idx ON parallel_maps (composition_id, chapter_b);
