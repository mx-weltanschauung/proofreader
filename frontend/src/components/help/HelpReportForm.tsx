import { useState } from 'react';
import { helpApi } from '../../services/help';
import { apiErrorMessage, apiErrorStatus } from '../../utils/apiError';

export function HelpReportForm({ id, onUnavailable }: { id: number; onUnavailable(): void }) {
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function report(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '');
    setBusy(true);
    setError('');
    try {
      await helpApi.report(id, reason);
      setSent(true);
    } catch (err) {
      if (apiErrorStatus(err) === 404) onUnavailable();
      else setError(apiErrorMessage(err, 'Не удалось отправить жалобу. Попробуйте ещё раз'));
    } finally {
      setBusy(false);
    }
  }

  if (sent) return <p role="status">Жалоба отправлена редакции</p>;
  if (!open) {
    return (
      <button className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>
        Пожаловаться
      </button>
    );
  }
  return (
    <form className="help-form" onSubmit={(event) => void report(event)}>
      <label>
        Причина жалобы
        <textarea name="reason" required maxLength={1000} rows={3} />
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="help-line">
        <button className="btn btn-primary btn-sm" disabled={busy}>
          Отправить жалобу
        </button>
        <button
          className="btn btn-ghost btn-sm"
          type="button"
          disabled={busy}
          onClick={() => setOpen(false)}
        >
          Отмена
        </button>
      </div>
    </form>
  );
}
