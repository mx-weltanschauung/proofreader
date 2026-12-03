CREATE TABLE manual_proofreading_starters (
    page_id bigint PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE
);

CREATE TABLE manual_proofreading_tasks (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    page_id bigint NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    user_id bigint REFERENCES users(id) ON DELETE SET NULL,
    chapter_id bigint REFERENCES chapters(id) ON DELETE SET NULL,
    state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'released', 'skipped', 'clean', 'suggested', 'question')),
    started_at timestamptz NOT NULL DEFAULT now(),
    submission_key text NOT NULL DEFAULT '',
    base_sha256 text NOT NULL DEFAULT '',
    base_version integer NOT NULL DEFAULT 0,
    result_sha256 text NOT NULL DEFAULT '',
    result_version integer NOT NULL DEFAULT 0,
    suggestion_id bigint UNIQUE REFERENCES page_suggestions(id) ON DELETE SET NULL,
    line_start integer NOT NULL DEFAULT 0,
    line_end integer NOT NULL DEFAULT 0,
    original text NOT NULL DEFAULT '',
    line_before text NOT NULL DEFAULT '',
    line_after text NOT NULL DEFAULT '',
    question text NOT NULL DEFAULT '',
    first_reading text NOT NULL DEFAULT '',
    second_user_id bigint REFERENCES users(id) ON DELETE SET NULL,
    second_reading text NOT NULL DEFAULT '',
    selected smallint NOT NULL DEFAULT 0 CHECK (selected BETWEEN 0 AND 2),
    decided_by bigint REFERENCES users(id) ON DELETE SET NULL,
    historical boolean NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX manual_proofreading_one_active_page ON manual_proofreading_tasks(page_id)
    WHERE state = 'active' AND user_id IS NOT NULL;
CREATE UNIQUE INDEX manual_proofreading_one_active_user ON manual_proofreading_tasks(user_id)
    WHERE state = 'active' AND user_id IS NOT NULL;
CREATE INDEX manual_proofreading_task_history ON manual_proofreading_tasks(page_id, id DESC);
CREATE INDEX manual_proofreading_user_history ON manual_proofreading_tasks(user_id, id DESC);
CREATE INDEX manual_proofreading_second_history ON manual_proofreading_tasks(second_user_id, id DESC)
    WHERE second_user_id IS NOT NULL;
CREATE INDEX manual_proofreading_questions ON manual_proofreading_tasks(id)
    WHERE state = 'question' AND selected = 0 AND second_reading <> '';

-- Все результаты рассчитаны на передачу другому читателю. Используем
-- общую для участников видимость, в том числе при просмотре редактором.
CREATE VIEW manual_proofreading_pages AS
SELECT p.*,
       p.preview_path <> '' AND NOT EXISTS (
           SELECT 1 FROM scans_hidden_works sw WHERE sw.id = p.work_id
       ) AND NOT EXISTS (
           SELECT 1 FROM scans_hidden_chapters sc
           WHERE sc.work_id = p.work_id AND p.page_number BETWEEN sc.start_page AND sc.end_page
       ) AS scan_allowed
FROM pages p
WHERE NOT EXISTS (SELECT 1 FROM closed_works cw WHERE cw.id = p.work_id)
  AND NOT EXISTS (
      SELECT 1 FROM closed_chapters cc
      WHERE cc.work_id = p.work_id AND p.page_number BETWEEN cc.start_page AND cc.end_page
  );
