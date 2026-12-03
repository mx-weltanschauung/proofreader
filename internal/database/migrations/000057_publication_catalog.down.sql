DROP VIEW catalog_publications;
DROP TABLE publication_editions;
ALTER TABLE works DROP COLUMN publication_year, DROP COLUMN publication_place, DROP COLUMN publisher;
