LOCK TABLE meeting_sessions, meeting_session_questions IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM meeting_sessions) THEN
        RAISE EXCEPTION 'шаг вниз 000077 удалил бы личные листы ведущих';
    END IF;
END $$;
DROP TABLE meeting_session_questions;
DROP TABLE meeting_sessions;
