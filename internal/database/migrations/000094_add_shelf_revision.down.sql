BEGIN;

-- The trigger function's only dependents are the shelf source triggers.
DROP FUNCTION mark_shelf_revision() CASCADE;
DROP FUNCTION fold_shelf_revision();
DROP VIEW shelf_revision;
DROP TABLE shelf_revision_checkpoint;
DROP TABLE shelf_revision_changes;

COMMIT;
