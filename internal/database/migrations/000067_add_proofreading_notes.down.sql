DO $$
BEGIN
    LOCK TABLE margin_notes IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM margin_notes WHERE kind = 'proofreading') THEN
        RAISE EXCEPTION 'шаг вниз 000067: в базе есть пометки вычитки';
    END IF;
END $$;

DROP INDEX margin_notes_proofreading_work_idx;
ALTER TABLE margin_notes
    DROP CONSTRAINT margin_notes_kind_shape,
    DROP COLUMN proofreading_status,
    DROP COLUMN kind;
