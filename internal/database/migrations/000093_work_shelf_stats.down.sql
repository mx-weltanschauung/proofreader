BEGIN;

LOCK TABLE works, chapters, pages IN SHARE ROW EXCLUSIVE MODE;

DROP TRIGGER count_work_shelf_pages_insert ON pages;
DROP TRIGGER count_work_shelf_pages_delete ON pages;
DROP TRIGGER count_work_shelf_pages_update ON pages;
DROP TRIGGER clear_work_shelf_page_counts ON pages;
DROP TRIGGER init_work_chapter_stats ON works;
DROP TRIGGER update_work_shelf_chapters_insert ON chapters;
DROP TRIGGER update_work_shelf_chapters_delete ON chapters;
DROP TRIGGER update_work_shelf_chapters_update ON chapters;
DROP TRIGGER clear_work_chapter_stats ON chapters;

DROP FUNCTION rebuild_work_shelf_stats(bigint);
DROP FUNCTION work_shelf_stats_mismatches(bigint);
DROP FUNCTION clear_work_chapter_stats();
DROP FUNCTION count_work_shelf_chapters();
DROP FUNCTION init_work_chapter_stats();
DROP FUNCTION calculate_work_chapter_stats(bigint);
DROP FUNCTION clear_work_shelf_page_counts();
DROP FUNCTION count_work_shelf_pages();

DROP INDEX chapters_shelf_top_idx;
DROP TABLE work_chapter_stats;
DROP TABLE work_page_status_counts;

COMMIT;
