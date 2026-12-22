-- Снимок однозначности заголовка в редакции, к которой его привязали.
-- Для старых строк однозначность неизвестна: после правки текста нужна сверка.
ALTER TABLE document_concept_assignments
    ADD COLUMN heading_was_unique BOOLEAN NOT NULL DEFAULT false;
