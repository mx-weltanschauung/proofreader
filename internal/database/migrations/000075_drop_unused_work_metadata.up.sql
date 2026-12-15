-- golang-migrate передаёт файл одним запросом в общей транзакции.
-- Проверки должны видеть записи, зафиксированные до получения блокировок.
SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
LOCK TABLE work_categories, categories, status_history IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM work_categories) THEN
        RAISE EXCEPTION 'Миграция 000075 остановлена: таблица work_categories содержит данные';
    END IF;
    IF EXISTS (SELECT 1 FROM categories) THEN
        RAISE EXCEPTION 'Миграция 000075 остановлена: таблица categories содержит данные';
    END IF;
    IF EXISTS (SELECT 1 FROM status_history) THEN
        RAISE EXCEPTION 'Миграция 000075 остановлена: таблица status_history содержит данные';
    END IF;
END;
$$;

DROP TABLE work_categories;
DROP TABLE categories;
DROP TABLE status_history;
