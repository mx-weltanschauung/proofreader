DELETE FROM help_subscriptions WHERE request_id IS NOT NULL;
ALTER TABLE help_subscriptions DROP CONSTRAINT help_subscription_scope, DROP CONSTRAINT help_subscription_unique;
ALTER TABLE help_subscriptions DROP COLUMN request_id,
    ADD CHECK ((kind IS NULL) <> (edition_id IS NULL)),
    ADD UNIQUE NULLS NOT DISTINCT (user_id, kind, edition_id);

DROP FUNCTION help_manual_target_visible(bigint);
DROP TABLE help_case_history, help_case_invitations;
ALTER TABLE help_parts DROP COLUMN title, DROP COLUMN acceptance, DROP COLUMN kind,
    DROP COLUMN manual_task_id, DROP COLUMN accepted_by;
ALTER TABLE help_requests DROP COLUMN is_case, DROP COLUMN case_revision, DROP COLUMN case_sample,
    DROP COLUMN case_outcome, DROP COLUMN case_remaining, DROP COLUMN followup_request_id;
