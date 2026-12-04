CREATE TABLE manual_proofreading_chapter_starters (
    chapter_id bigint PRIMARY KEY REFERENCES chapters(id) ON DELETE CASCADE
);

CREATE VIEW manual_proofreading_starter_pages AS
SELECT page_id FROM manual_proofreading_starters
UNION
SELECT p.id
FROM manual_proofreading_chapter_starters s
JOIN chapters c ON c.id = s.chapter_id
JOIN pages p ON p.work_id = c.work_id AND p.page_number BETWEEN c.start_page AND c.end_page;
