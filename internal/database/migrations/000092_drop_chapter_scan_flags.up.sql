CREATE OR REPLACE VIEW manual_proofreading_pages AS
SELECT p.id, p.work_id, p.page_number, p.preview_path, p.content_markdown, p.status,
       p.chapter_id, p.created_at, p.updated_at, p.search_vector,
       p.preview_path <> '' AND NOT w.scans_hidden AS scan_allowed
FROM pages p JOIN works w ON w.id = p.work_id
WHERE NOT EXISTS (SELECT 1 FROM closed_works cw WHERE cw.id = p.work_id);

DROP VIEW scans_hidden_chapters;
ALTER TABLE chapters DROP COLUMN scans_hidden;
