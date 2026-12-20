package repository

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"proofreader/internal/auth"
)

type AuthSessionRepository struct {
	pool *pgxpool.Pool
}

func NewAuthSessionRepository(pool *pgxpool.Pool) *AuthSessionRepository {
	return &AuthSessionRepository{pool: pool}
}

func (r *AuthSessionRepository) StaffSessionActive(ctx context.Context, id string, userID, version int64) (bool, error) {
	var active bool
	err := r.pool.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM users
			WHERE id = $2 AND role IN ('administrator', 'editor') AND auth_version = $3
			AND NOT EXISTS (SELECT 1 FROM revoked_staff_sessions WHERE token_id = $1)
		)`, id, userID, version).Scan(&active)
	return active, err
}

func (r *AuthSessionRepository) CreateReaderSession(ctx context.Context, session auth.ReaderSession) (bool, error) {
	tag, err := r.pool.Exec(ctx, `
		WITH expired AS (DELETE FROM reader_impersonation_sessions WHERE expires_at <= now())
		INSERT INTO reader_impersonation_sessions
			(token_id, parent_token_id, administrator_id, reader_id, parent_auth_version, expires_at)
		SELECT $1, $2, a.id, u.id, $5, $6
		FROM users a JOIN users u ON u.id = $4
		WHERE a.id = $3 AND a.role = 'administrator' AND a.auth_version = $5
		  AND u.role = 'reader' AND $6 > now()
		  AND NOT EXISTS (SELECT 1 FROM revoked_staff_sessions WHERE token_id = $2)
	`, session.ID, session.ParentID, session.AdministratorID, session.ReaderID, session.AuthVersion, session.ExpiresAt)
	return tag.RowsAffected() == 1, err
}

func (r *AuthSessionRepository) ReaderSessionActive(ctx context.Context, id string, administratorID, readerID int64) (bool, error) {
	var active bool
	err := r.pool.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1
			FROM reader_impersonation_sessions s
			JOIN users a ON a.id = s.administrator_id
			JOIN users u ON u.id = s.reader_id
			WHERE s.token_id = $1 AND a.id = $2 AND u.id = $3 AND s.expires_at > now()
			  AND a.role = 'administrator' AND a.auth_version = s.parent_auth_version AND u.role = 'reader'
			  AND NOT EXISTS (SELECT 1 FROM revoked_staff_sessions WHERE token_id = s.parent_token_id)
		)`, id, administratorID, readerID).Scan(&active)
	return active, err
}

func (r *AuthSessionRepository) DeleteReaderSession(ctx context.Context, id string) error {
	_, err := r.pool.Exec(ctx, `DELETE FROM reader_impersonation_sessions WHERE token_id = $1`, id)
	return err
}

func (r *AuthSessionRepository) RevokeStaffSession(ctx context.Context, id string, expires time.Time) error {
	_, err := r.pool.Exec(ctx, `
		WITH expired AS (DELETE FROM revoked_staff_sessions WHERE expires_at <= now())
		INSERT INTO revoked_staff_sessions (token_id, expires_at)
		SELECT $1, $2 WHERE $2 > now()
		ON CONFLICT (token_id) DO NOTHING
	`, id, expires)
	return err
}
