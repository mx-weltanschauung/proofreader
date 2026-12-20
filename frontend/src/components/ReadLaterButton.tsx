import { useTranslation } from 'react-i18next';
import { useContext } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { useAuth } from '../hooks/useAuth';
import { useChangeReadLater, useReadLater } from '../hooks/useReadLater';
import type { ReadLaterTarget } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import './ReadLaterButton.css';

type Props = {
  target: ReadLaterTarget;
  title: string;
  compact?: boolean | 'icon';
};

export function ReadLaterButton(props: Props) {
  const { isAuthenticated, user } = useAuth();
  const client = useContext(QueryClientContext);
  if (!isAuthenticated || !user || !client) return null;

  return (
    <Toggle
      key={`${user.id}/${props.target.kind}/${props.target.id}`}
      {...props}
      userId={user.id}
    />
  );
}

function Toggle({ target, title, compact, userId }: Props & { userId: number }) {
  const { t } = useTranslation();
  const shelf = useReadLater(userId);
  const change = useChangeReadLater(userId, target);
  const saved =
    shelf.data?.some((entry) =>
      target.kind === 'chapter'
        ? entry.chapter_id === target.id
        : entry.chapter_id === undefined && entry.work_id === target.id,
    ) ?? false;
  const label = saved ? t('readLater.remove') : t('readLater.add');

  return (
    <button
      type="button"
      className={
        compact === 'icon'
          ? 'read-later-compact read-later-icon'
          : compact
            ? 'read-later-compact'
            : 'btn btn-secondary'
      }
      title={label}
      aria-label={t(saved ? 'readLater.removeTitle' : 'readLater.addTitle', { title })}
      aria-pressed={saved}
      disabled={shelf.isPending || change.isPending}
      onClick={() =>
        change.mutate(!saved, {
          onError: (error) => toast.error(apiErrorMessage(error, t('readLater.failed'))),
        })
      }
    >
      {compact === 'icon' ? (
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <path
            d="M4 2h8v12l-4-3-4 3z"
            fill={saved ? 'currentColor' : 'none'}
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      ) : saved ? (
        t('readLater.saved')
      ) : (
        t('readLater.add')
      )}
    </button>
  );
}
