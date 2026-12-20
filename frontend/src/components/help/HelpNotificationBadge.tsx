import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { HELP_NOTIFICATIONS_READ, helpApi } from '../../services/help';

export function HelpNotificationBadge() {
  const { t } = useTranslation();
  const [count, setCount] = useState(0);
  const { key } = useLocation();
  useEffect(() => {
    let active = true;
    let version = 0;
    async function refresh() {
      if (document.visibilityState === 'hidden') return;
      const snapshot = ++version;
      try {
        const { data } = await helpApi.unread();
        if (active && snapshot === version) setCount(data.count);
      } catch {
        if (active && snapshot === version) setCount(0);
      }
    }
    const load = () => {
      void refresh();
    };
    load();
    document.addEventListener('visibilitychange', load);
    window.addEventListener(HELP_NOTIFICATIONS_READ, load);
    const interval = window.setInterval(load, 60_000);
    return () => {
      active = false;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', load);
      window.removeEventListener(HELP_NOTIFICATIONS_READ, load);
    };
  }, [key]);

  return count > 0 ? (
    <Link
      to="/mine#help-activity"
      className="login-link header-replies"
      aria-label={t('nav.helpNotifications', { count })}
    >
      {t('nav.helpNotificationsLabel')}
      <span className="header-badge">{count}</span>
    </Link>
  ) : null;
}
