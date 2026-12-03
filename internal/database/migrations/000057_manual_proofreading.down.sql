DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM manual_proofreading_tasks WHERE state IN ('clean', 'suggested', 'question')) THEN
        RAISE EXCEPTION 'шаг вниз 000057 потеряет результаты ручной вычитки';
    END IF;
END $$;

DROP VIEW manual_proofreading_pages;
DROP TABLE manual_proofreading_tasks;
DROP TABLE manual_proofreading_starters;
