-- golang-migrate передаёт файл одним запросом в общей транзакции.
-- Проверка должна видеть записи, зафиксированные, пока ждала блокировка.
SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
SET LOCAL row_security = off;
LOCK TABLE footnotes IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM footnotes) THEN
        RAISE EXCEPTION 'Миграция 000074 остановлена: в таблице footnotes есть записи. Выясните их происхождение и сохраните данные перед обновлением.';
    END IF;
END;
$$;

DROP TABLE footnotes;
