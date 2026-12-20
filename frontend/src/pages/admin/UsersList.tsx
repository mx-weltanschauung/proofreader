import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { usersApi } from '../../services/api';
import type { AdminUser, UserRole } from '../../types';
import { apiErrorMessage, apiErrorStatus } from '../../utils/apiError';
import { roleLabel } from '../../utils/roleLabel';
import './UsersList.css';

function errorMessage(err: unknown, fallback: string, lastAdmin: string): string {
  if (apiErrorStatus(err) === 409) return lastAdmin;
  return apiErrorMessage(err, fallback);
}

export const UsersList: React.FC = () => {
  const { t } = useTranslation('admin');
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const error = failure
    ? errorMessage(failure.cause, t('users.loadFailed'), t('users.lastAdmin'))
    : '';

  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('editor');
  const [isCreating, setIsCreating] = useState(false);

  const adminCount = users.filter((u) => u.role === 'administrator').length;

  const loadUsers = useCallback(async () => {
    try {
      const response = await usersApi.list();
      setUsers(response.data || []);
    } catch (err: unknown) {
      setFailure({ cause: err });
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    // Загрузчик забирает свои ошибки во внутреннем catch и не реджектится,
    // поэтому промис здесь честно отбрасывается, а не проглатывается.
    // set-state-in-effect: все setState загрузчика стоят после await, синхронного
    // каскада рендеров нет. Правило требует унести загрузку из эффекта целиком —
    // это переезд на react-query, вынесенный в отдельную задачу. Апстрим-issue
    // facebook/react#34905 висит со статусом Unconfirmed.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadUsers();
  }, [loadUsers]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmail || !newPassword) return;

    setIsCreating(true);
    try {
      await usersApi.create({ email: newEmail, password: newPassword, role: newRole });
      toast.success(t('users.created'));
      setNewEmail('');
      setNewPassword('');
      setNewRole('editor');
      await loadUsers();
    } catch (err: unknown) {
      toast.error(errorMessage(err, t('users.createFailed'), t('users.lastAdmin')));
    } finally {
      setIsCreating(false);
    }
  };

  const handleRoleChange = async (user: AdminUser, role: UserRole) => {
    try {
      await usersApi.update(user.id, { role });
      toast.success(t('users.roleSaved'));
      await loadUsers();
    } catch (err: unknown) {
      toast.error(errorMessage(err, t('users.roleFailed'), t('users.lastAdmin')));
    }
  };

  const handleResetPassword = async (user: AdminUser) => {
    const password = window.prompt(t('users.resetPrompt', { email: user.email }));
    if (!password) return;

    try {
      await usersApi.update(user.id, { password });
      toast.success(t('users.passwordSaved'));
    } catch (err: unknown) {
      toast.error(errorMessage(err, t('users.passwordFailed'), t('users.lastAdmin')));
    }
  };

  const handleDelete = async (user: AdminUser) => {
    if (!window.confirm(t('users.deleteConfirm', { email: user.email }))) return;

    try {
      await usersApi.remove(user.id);
      toast.success(t('users.deleted'));
      await loadUsers();
    } catch (err: unknown) {
      toast.error(errorMessage(err, t('users.deleteFailed'), t('users.lastAdmin')));
    }
  };

  if (isLoading) {
    return <div className="loading-state">{t('users.loading')}</div>;
  }

  return (
    <div className="users-list-container">
      <h1>{t('users.heading')}</h1>

      {error && <div className="error-message">{error}</div>}

      <form className="user-create-form" onSubmit={handleCreate}>
        <h2>{t('users.createHeading')}</h2>
        <div className="user-create-form-fields">
          <input
            type="email"
            aria-label={t('users.email')}
            placeholder={t('users.email')}
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            required
          />
          <input
            type="password"
            aria-label={t('users.password')}
            placeholder={t('users.password')}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            required
          />
          <select
            aria-label={t('users.role')}
            value={newRole}
            onChange={(e) => setNewRole(e.target.value as UserRole)}
          >
            <option value="editor">{roleLabel('editor')}</option>
            <option value="administrator">{roleLabel('administrator')}</option>
          </select>
          <button type="submit" disabled={isCreating}>
            {isCreating ? t('users.creating') : t('users.create')}
          </button>
        </div>
      </form>

      <table className="users-table">
        <thead>
          <tr>
            <th>{t('users.email')}</th>
            <th>{t('users.role')}</th>
            <th>{t('users.actions')}</th>
          </tr>
        </thead>
        <tbody>
          {users.map((user) => {
            const isLastAdmin = user.role === 'administrator' && adminCount <= 1;
            return (
              <tr key={user.id}>
                <td>{user.email}</td>
                <td>
                  <select
                    aria-label={t('users.roleFor', { email: user.email })}
                    value={user.role}
                    disabled={isLastAdmin}
                    onChange={(e) => handleRoleChange(user, e.target.value as UserRole)}
                  >
                    <option value="editor">{roleLabel('editor')}</option>
                    <option value="administrator">{roleLabel('administrator')}</option>
                  </select>
                </td>
                <td className="users-table-actions">
                  <button type="button" onClick={() => handleResetPassword(user)}>
                    {t('users.resetPassword')}
                  </button>
                  <button
                    type="button"
                    className="danger-button"
                    disabled={isLastAdmin}
                    onClick={() => handleDelete(user)}
                  >
                    {t('remove')}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
