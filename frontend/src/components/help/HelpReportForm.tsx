import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { helpApi } from '../../services/help';
import { apiErrorMessage, apiErrorStatus } from '../../utils/apiError';

export function HelpReportForm({ id, onUnavailable }: { id: number; onUnavailable(): void }) {
  const { t } = useTranslation('helpRequests');
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ cause: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t('report.failed')) : '';

  async function report(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '');
    setBusy(true);
    setFailure(undefined);
    try {
      await helpApi.report(id, reason);
      setSent(true);
    } catch (err) {
      if (apiErrorStatus(err) === 404) onUnavailable();
      else setFailure({ cause: err });
    } finally {
      setBusy(false);
    }
  }

  if (sent) return <p role="status">{t('report.sent')}</p>;
  if (!open) {
    return (
      <button className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>
        {t('report.open')}
      </button>
    );
  }
  return (
    <form className="help-form" onSubmit={(event) => void report(event)}>
      <label>
        {t('report.reason')}
        <textarea name="reason" required maxLength={1000} rows={3} />
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="help-line">
        <button className="btn btn-primary btn-sm" disabled={busy}>
          {t('report.submit')}
        </button>
        <button
          className="btn btn-ghost btn-sm"
          type="button"
          disabled={busy}
          onClick={() => setOpen(false)}
        >
          {t('cancel')}
        </button>
      </div>
    </form>
  );
}
