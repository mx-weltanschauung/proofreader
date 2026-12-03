ALTER TABLE works ADD COLUMN publication_year integer CHECK (publication_year BETWEEN 1 AND 9999),
                  ADD COLUMN publication_place text NOT NULL DEFAULT '',
                  ADD COLUMN publisher text NOT NULL DEFAULT '';

-- Пара хранится один раз. Оба перехода появляются после одной сверки.
CREATE TABLE publication_editions (
    first_chapter_id bigint REFERENCES chapters(id) ON DELETE CASCADE,
    second_chapter_id bigint REFERENCES chapters(id) ON DELETE CASCADE,
    evidence text NOT NULL CHECK (btrim(evidence) <> ''),
    confirmed_by bigint REFERENCES users(id) ON DELETE SET NULL,
    confirmed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (first_chapter_id, second_chapter_id),
    CHECK (first_chapter_id < second_chapter_id)
);
CREATE INDEX publication_editions_second_idx ON publication_editions (second_chapter_id);

CREATE VIEW catalog_publications AS
SELECT c.id, c.work_id, c.title, c.start_page, c.end_page
FROM chapters c
JOIN works w ON w.id = c.work_id
WHERE NOT c.is_apparatus AND (
    (w.role = 'volume' AND c.type = 'story')
    OR (w.role = 'journal_issue' AND c.article_kind IS NOT NULL)
);
