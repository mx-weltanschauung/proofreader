DROP TABLE reader_impersonation_sessions;
DROP TABLE revoked_staff_sessions;
DROP TRIGGER users_auth_version ON users;
DROP FUNCTION bump_user_auth_version();
ALTER TABLE users DROP COLUMN auth_version;
