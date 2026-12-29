ALTER TABLE chapters ADD COLUMN scans_hidden boolean NOT NULL DEFAULT false;
CREATE INDEX chapters_scans_hidden_idx ON chapters (id) WHERE scans_hidden;

CREATE VIEW scans_hidden_chapters AS
    SELECT id, work_id, start_page, end_page FROM chapters WHERE false;

CREATE OR REPLACE VIEW manual_proofreading_pages AS
SELECT p.id, p.work_id, p.page_number, p.preview_path, p.content_markdown, p.status,
       p.chapter_id, p.created_at, p.updated_at, p.search_vector,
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
