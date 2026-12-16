LOCK TABLE collection_meetings, collection_questions, collection_question_items IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM collection_question_items)
        OR EXISTS (SELECT 1 FROM collection_questions GROUP BY meeting_id HAVING count(*) > 1)
    THEN
        RAISE EXCEPTION 'шаг вниз 000076 потерял бы вопросы или их связи с текстами';
    END IF;
END $$;

ALTER TABLE collection_meetings ADD COLUMN question text NOT NULL DEFAULT '';
UPDATE collection_meetings m SET question = q.body
FROM collection_questions q WHERE q.meeting_id = m.id;

DROP TABLE collection_question_items;
DROP TABLE collection_questions;
