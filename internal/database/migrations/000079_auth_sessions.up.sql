ALTER TABLE users ADD COLUMN auth_version bigint NOT NULL DEFAULT 0;

CREATE FUNCTION bump_user_auth_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.auth_version := OLD.auth_version + 1;
    RETURN NEW;
END;
$$;

CREATE TRIGGER users_auth_version
BEFORE UPDATE OF role, password_hash ON users
FOR EACH ROW
WHEN (OLD.role IS DISTINCT FROM NEW.role OR OLD.password_hash IS DISTINCT FROM NEW.password_hash)
EXECUTE FUNCTION bump_user_auth_version();

CREATE TABLE revoked_staff_sessions (
    token_id text PRIMARY KEY,
    expires_at timestamptz NOT NULL
);
CREATE INDEX revoked_staff_sessions_expiry ON revoked_staff_sessions (expires_at);

CREATE TABLE reader_impersonation_sessions (
    token_id text PRIMARY KEY,
    administrator_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reader_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    parent_token_id text NOT NULL,
    parent_auth_version bigint NOT NULL,
    expires_at timestamptz NOT NULL
);
CREATE INDEX reader_impersonation_sessions_expiry ON reader_impersonation_sessions (expires_at);
CREATE INDEX reader_impersonation_sessions_administrator ON reader_impersonation_sessions (administrator_id);
CREATE INDEX reader_impersonation_sessions_reader ON reader_impersonation_sessions (reader_id);
