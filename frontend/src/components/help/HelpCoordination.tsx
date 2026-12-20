import { useTranslation } from 'react-i18next';
import { useRef, useState } from 'react';
import { createHelpKey, helpApi } from '../../services/help';
import type { HelpRequest } from '../../services/help';
import { apiErrorMessage, apiErrorStatus } from '../../utils/apiError';

type Form = 'question' | 'extend' | 'remove' | number;

export function HelpCoordination({
  request,
  signedIn,
  onChanged,
}: {
  request: HelpRequest;
  signedIn: boolean;
  onChanged(): Promise<void>;
}) {
  const { t } = useTranslation('helpRequests');
  const [form, setForm] = useState<Form>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ key: string; cause?: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const pending = useRef(new Map<string, string>());
  const questions = request.questions ?? [];
  const active =
    request.moderation_status === 'approved' && !request.is_closed && !request.withdrawn_reason;
  const canAsk = signedIn && !request.is_leader && active && request.open;
  const canExtend = active && (request.is_author || request.is_leader);
  const canRemove = active && request.is_author;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (form === undefined) return;
    const value = String(new FormData(event.currentTarget).get('value') ?? '').trim();
    if (!value) {
      setFailure({ key: 'coordination.required' });
      return;
    }
    const identity = JSON.stringify([form, value, request.revision]);
    const key = pending.current.get(identity) ?? createHelpKey();
    pending.current.set(identity, key);
    setBusy(true);
    setFailure(undefined);
    try {
      if (form === 'question') {
        await helpApi.question(request.id, value, key);
      } else if (typeof form === 'number') {
        await helpApi.answer(request.id, form, value, key);
      } else {
        await helpApi.manage(request.id, {
          action: form,
          revision: request.revision,
          ...(form === 'extend' ? { due_date: value } : { reason: value }),
          action_key: key,
        });
      }
      pending.current.delete(identity);
      setForm(undefined);
      await onChanged();
    } catch (err) {
      setFailure({ cause: err, key: 'view.actionFailed' });
      const status = apiErrorStatus(err);
      if (status === 404 || status === 409) await onChanged();
    } finally {
      setBusy(false);
    }
  }

  function cancel() {
    setForm(undefined);
    setFailure(undefined);
  }

  function open(next: Form) {
    setForm(next);
    setFailure(undefined);
  }

  function renderForm(target: Form, label: string, button: string, limit = 4000) {
    if (form !== target || !active) return null;
    return (
      <form className="help-form" onSubmit={(event) => void submit(event)} key={target}>
        <label>
          {label}
          {target === 'extend' ? (
            <input name="value" type="date" defaultValue={request.due_date} required />
          ) : (
            <textarea name="value" required maxLength={limit} rows={3} />
          )}
        </label>
        <div className="help-line">
          <button className="btn btn-primary btn-sm" disabled={busy}>
            {button}
          </button>
          <button className="btn btn-ghost btn-sm" type="button" disabled={busy} onClick={cancel}>
            {t('cancel')}
          </button>
        </div>
      </form>
    );
  }

  return (
    <>
      {(questions.length > 0 || canAsk) && (
        <section className="help-card" id="help-questions" aria-labelledby="help-questions-title">
          <h2 id="help-questions-title">{t('coordination.questions')}</h2>
          {questions.map((question) => (
            <div className="help-offer" key={question.id}>
              <p className="help-text">
                <strong>{question.mine ? t('coordination.yourQuestion') : question.author}</strong>{' '}
                · {question.body}
              </p>
              {question.answer && (
                <p className="help-text">
                  <strong>{question.answered_by ?? t('coordination.answer')}</strong> ·{' '}
                  {question.answer}
                </p>
              )}
              {active && request.is_leader && !question.answer && form !== question.id && (
                <button
                  className="btn btn-secondary btn-sm"
                  disabled={busy}
                  onClick={() => open(question.id)}
                >
                  {t('coordination.reply')}
                </button>
              )}
              {renderForm(question.id, t('coordination.replyText'), t('coordination.sendReply'))}
            </div>
          ))}
          {canAsk && form !== 'question' && (
            <button
              className="btn btn-secondary btn-sm"
              disabled={busy}
              onClick={() => open('question')}
            >
              {t('coordination.ask')}
            </button>
          )}
          {canAsk &&
            renderForm('question', t('coordination.yourQuestion'), t('coordination.sendQuestion'))}
        </section>
      )}
      {(canExtend || canRemove) && (
        <>
          <div className="help-line">
            {canExtend && form !== 'extend' && (
              <button
                className="btn btn-secondary btn-sm"
                disabled={busy}
                onClick={() => open('extend')}
              >
                {request.due_date ? t('coordination.extend') : t('coordination.setDeadline')}
              </button>
            )}
            {canRemove && form !== 'remove' && (
              <button
                className="btn btn-ghost btn-sm"
                disabled={busy}
                onClick={() => open('remove')}
              >
                {t('coordination.remove')}
              </button>
            )}
          </div>
          {canExtend &&
            renderForm('extend', t('coordination.newDueDate'), t('coordination.saveDueDate'))}
          {canRemove &&
            renderForm(
              'remove',
              t('coordination.removeReason'),
              t('coordination.confirmRemove'),
              1000,
            )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
