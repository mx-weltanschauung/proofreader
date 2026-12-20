import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { HELP_KINDS, helpPath } from '../../services/help';
import type { HelpKind, HelpRequest } from '../../services/help';
import { helpCasesApi } from '../../services/helpCases';
import type { HelpCase, HelpCaseAction, HelpCaseTask } from '../../services/helpCases';
import { manualTaskPath } from '../../services/manualProofreading';
import { apiErrorMessage, apiErrorStatus } from '../../utils/apiError';
import { printedFolio } from '../../utils/folio';

type CaseAction = (action: HelpCaseAction) => Promise<boolean>;

type TaskDraft = HelpCaseTask & { key: number; manualLink: string };

function parseManualLink(input: string): number | undefined {
  const url = new URL(input, window.location.origin);
  const match = /^\/proofread\/tasks\/(\d+)\/?$/.exec(url.pathname);
  const id = Number(match?.[1]);
  return url.origin === window.location.origin && Number.isSafeInteger(id) && id > 0
    ? id
    : undefined;
}

function CaseTasksForm({
  request,
  active,
  onAct,
  busy,
  onCancel,
}: {
  request: HelpRequest;
  active: HelpCase;
  onAct: CaseAction;
  busy: boolean;
  onCancel(): void;
}) {
  const { t } = useTranslation('helpRequests');
  const [sample, setSample] = useState(active.sample ?? '');
  const [tasks, setTasks] = useState<TaskDraft[]>(() =>
    (active.tasks ?? []).map((task, i) => {
      const part = request.parts.find((p) => p.id === task.id);
      const start = part?.start == null ? null : printedFolio(part.start, request);
      const end = part?.end == null ? null : printedFolio(part.end, request);
      return {
        ...task,
        title:
          task.title ||
          (start && end
            ? t('part.folio', { folio: start === end ? start : `${start}–${end}` })
            : request.title),
        key: i,
        manualLink: task.manual_task_id ? manualTaskPath(task.manual_task_id) : '',
      };
    }),
  );
  const [nextKey, setNextKey] = useState(tasks.length);
  const [failure, setFailure] = useState<{ key: string; cause?: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';

  function edit(key: number, change: Partial<TaskDraft>) {
    setTasks((items) => items.map((item) => (item.key === key ? { ...item, ...change } : item)));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFailure(undefined);
    const outgoing: HelpCaseTask[] = [];
    for (const task of tasks) {
      let manual: number | undefined;
      if (task.manualLink.trim()) {
        try {
          manual = parseManualLink(task.manualLink.trim());
        } catch {
          manual = undefined;
        }
        if (!manual) {
          setFailure({ key: 'case.manualUrlInvalid' });
          return;
        }
      }
      outgoing.push({
        id: task.id,
        title: task.title,
        acceptance: task.acceptance,
        kind: task.kind,
        ...(manual
          ? { manual_task_id: manual }
          : task.manual_task_id
            ? { remove_manual: true }
            : {}),
      });
    }
    if (await onAct({ action: 'configure', sample, tasks: outgoing })) onCancel();
  }

  return (
    <form className="help-form" onSubmit={(event) => void submit(event)}>
      <label>
        {t('case.sampleOptional')}
        <textarea
          value={sample}
          onChange={(event) => setSample(event.target.value)}
          rows={2}
          maxLength={2000}
          placeholder={t('case.samplePlaceholder')}
        />
      </label>
      {tasks.map((task, i) => (
        <fieldset className="help-form" key={task.key}>
          <legend>{t('case.taskNumber', { number: i + 1 })}</legend>
          <label>
            {t('case.taskTitle')}
            <input
              aria-label={t('case.taskTitleNumber', { number: i + 1 })}
              required
              maxLength={160}
              value={task.title}
              onChange={(event) => edit(task.key, { title: event.target.value })}
            />
          </label>
          <label>
            {t('case.acceptance')}
            <textarea
              aria-label={t('case.taskAcceptanceNumber', { number: i + 1 })}
              required
              maxLength={1000}
              rows={2}
              value={task.acceptance}
              onChange={(event) => edit(task.key, { acceptance: event.target.value })}
            />
          </label>
          <label>
            <span id={`case-kind-${task.key}`}>{t('form.kind')}</span>
            <select
              aria-labelledby={`case-kind-${task.key}`}
              value={task.kind}
              onChange={(event) => {
                const kind = event.target.value as HelpKind;
                edit(task.key, { kind, ...(kind !== 'proofread' ? { manualLink: '' } : {}) });
              }}
            >
              {Object.keys(HELP_KINDS).map((key) => (
                <option key={key} value={key}>
                  {t(`kind.${key}`)}
                </option>
              ))}
            </select>
          </label>
          {task.kind === 'proofread' && (
            <label>
              {t('case.manualUrl')}
              <input
                value={task.manualLink}
                onChange={(event) => edit(task.key, { manualLink: event.target.value })}
              />
            </label>
          )}
          {!task.id && (
            <div>
              <button
                className="btn btn-ghost btn-sm"
                type="button"
                onClick={() => setTasks((items) => items.filter((item) => item.key !== task.key))}
              >
                {t('case.removeTask')}
              </button>
            </div>
          )}
        </fieldset>
      ))}
      {error && <p role="alert">{error}</p>}
      <div className="help-line">
        {tasks.length < 24 && (
          <button
            className="btn btn-secondary btn-sm"
            type="button"
            onClick={() => {
              setTasks((items) => [
                ...items,
                { key: nextKey, title: '', acceptance: '', kind: request.kind, manualLink: '' },
              ]);
              setNextKey(nextKey + 1);
            }}
          >
            {t('case.addTask')}
          </button>
        )}
        <button className="btn btn-primary btn-sm" disabled={busy}>
          {t('case.saveTasks')}
        </button>
        <button className="btn btn-ghost btn-sm" type="button" onClick={onCancel}>
          {t('cancel')}
        </button>
      </div>
    </form>
  );
}

function CaseOutcome({ active }: { active: HelpCase }) {
  const { t } = useTranslation('helpRequests');
  return (
    <section aria-labelledby="help-case-outcome">
      <h3 id="help-case-outcome">{t('case.outcome')}</h3>
      <p className="help-text">{active.outcome}</p>
      {(active.results ?? []).map((result) => (
        <div className="help-offer" key={result.part_id}>
          <strong>{result.title || t('case.acceptedResult')}</strong>
          <p className="help-text">{result.text}</p>
          <p className="help-line">
            <span>{t('case.acceptedBy', { name: result.accepted_by })}</span>
            {result.printed_page && (
              <span>{t('part.printedPageNumber', { page: result.printed_page })}</span>
            )}
            {result.source &&
              (result.source.startsWith('/') ? (
                <Link to={result.source}>{t('case.openResult')}</Link>
              ) : (
                <a href={result.source} rel="noreferrer">
                  {t('part.openSource')}
                </a>
              ))}
          </p>
        </div>
      ))}
      {active.remaining && (
        <p className="help-text">
          <strong>{t('case.remainingLabel')}</strong> {active.remaining}
        </p>
      )}
      {active.followup_id && <Link to={helpPath(active.followup_id)}>{t('case.followup')}</Link>}
    </section>
  );
}

export function HelpCasePanel({
  request,
  signedIn,
  onChanged,
}: {
  request: HelpRequest;
  signedIn: boolean;
  onChanged(): void;
}) {
  const { t } = useTranslation('helpRequests');
  const [active, setActive] = useState<HelpCase>();
  const [failure, setFailure] = useState<{ key: string; cause?: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const [busy, setBusy] = useState(false);
  const [editor, setEditor] = useState<'tasks' | 'invite' | 'finish'>();
  useEffect(() => {
    let current = true;
    void helpCasesApi
      .get(request.id)
      .then(({ data }) => {
        if (current) setActive(data);
      })
      .catch(() => {
        if (current) setActive(undefined);
      });
    return () => {
      current = false;
    };
  }, [request]);
  if (!active) return null;
  const c = active;
  const open =
    request.moderation_status === 'approved' &&
    !c.finished &&
    !request.is_closed &&
    !request.withdrawn_reason;
  const accepted = request.parts.some((part) => part.state === 'accepted');
  const partial = request.parts.some((part) => part.state !== 'accepted');

  const act: CaseAction = async (action) => {
    setBusy(true);
    setFailure(undefined);
    try {
      await helpCasesApi.act(request.id, c.revision, action);
      setActive((await helpCasesApi.get(request.id)).data);
      onChanged();
      return true;
    } catch (err) {
      setFailure({ cause: err, key: 'case.saveFailed' });
      if (apiErrorStatus(err) === 409) onChanged();
      return false;
    } finally {
      setBusy(false);
    }
  };

  async function follow() {
    setBusy(true);
    setFailure(undefined);
    try {
      await helpCasesApi.follow(request.id, !c.following);
      setActive((await helpCasesApi.get(request.id)).data);
    } catch (err) {
      setFailure({ cause: err, key: 'subscriptions.saveFailed' });
    } finally {
      setBusy(false);
    }
  }

  function submit(event: React.FormEvent<HTMLFormElement>, action: 'invite' | 'finish') {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const input: HelpCaseAction =
      action === 'invite'
        ? { action, nickname: String(data.get('nickname') ?? '') }
        : {
            action,
            outcome: String(data.get('outcome') ?? ''),
            remaining: String(data.get('remaining') ?? ''),
          };
    void act(input).then((saved) => {
      if (saved) setEditor(undefined);
    });
  }

  if (!c.is_case && !signedIn) return null;
  return (
    <section className="help-card" aria-label={t('case.heading')}>
      {c.is_case && <h2>{t('case.heading')}</h2>}
      {c.is_case && <p>{t('case.leader', { name: c.leader })}</p>}
      {c.sample && (
        <p className="help-text">
          <strong>{t('case.sampleLabel')}</strong> {c.sample}
        </p>
      )}
      {c.finished && <CaseOutcome active={c} />}
      <div className="help-line">
        {signedIn && request.moderation_status === 'approved' && (
          <button
            className="btn btn-secondary btn-sm"
            disabled={busy}
            onClick={() => void follow()}
          >
            {c.following ? t('case.unfollow') : t('case.follow')}
          </button>
        )}
        {c.is_leader && open && (
          <>
            <button
              className="btn btn-secondary btn-sm"
              disabled={busy}
              onClick={() => setEditor('tasks')}
            >
              {c.is_case ? t('case.editTasks') : t('case.splitTasks')}
            </button>
            {c.is_case && (
              <button
                className="btn btn-secondary btn-sm"
                disabled={busy}
                onClick={() => setEditor('invite')}
              >
                {t('case.transfer')}
              </button>
            )}
            {c.is_case && accepted && (
              <button
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={() => setEditor('finish')}
              >
                {t('case.finish')}
              </button>
            )}
          </>
        )}
      </div>
      {c.invitation && (
        <p className="help-line">
          <span>
            {c.invitation.mine
              ? t('case.invitedBy', { name: c.invitation.sender })
              : t('case.invited', { name: c.invitation.recipient })}
          </span>
          {c.invitation.mine && (
            <>
              <button
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={() => void act({ action: 'take_lead', invitation_id: c.invitation!.id })}
              >
                {t('case.takeLead')}
              </button>
              <button
                className="btn btn-ghost btn-sm"
                disabled={busy}
                onClick={() =>
                  void act({ action: 'decline_lead', invitation_id: c.invitation!.id })
                }
              >
                {t('case.declineLead')}
              </button>
            </>
          )}
        </p>
      )}
      {open && c.is_leader && editor === 'tasks' && (
        <CaseTasksForm
          request={request}
          active={c}
          onAct={act}
          busy={busy}
          onCancel={() => setEditor(undefined)}
        />
      )}
      {open && c.is_leader && editor === 'invite' && (
        <form className="help-form" onSubmit={(event) => submit(event, 'invite')}>
          <label>
            {t('case.participant')}
            <input name="nickname" required maxLength={64} />
          </label>
          <div className="help-line">
            <button className="btn btn-primary btn-sm" disabled={busy}>
              {t('case.invite')}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setEditor(undefined)}
            >
              {t('cancel')}
            </button>
          </div>
        </form>
      )}
      {open && c.is_leader && editor === 'finish' && (
        <form className="help-form" onSubmit={(event) => submit(event, 'finish')}>
          <label>
            {t('case.outcome')}
            <textarea name="outcome" required maxLength={4000} rows={3} />
          </label>
          {partial && (
            <label>
              {t('case.remainingPrompt')}
              <textarea name="remaining" required maxLength={4000} rows={3} />
              <span className="help-meta">{t('case.remainingHelp')}</span>
            </label>
          )}
          <div className="help-line">
            <button className="btn btn-primary btn-sm" disabled={busy}>
              {t('case.publish')}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setEditor(undefined)}
            >
              {t('cancel')}
            </button>
          </div>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {!!c.history?.length && (
        <details>
          <summary>{t('case.history')}</summary>
          <ul>
            {c.history.map((entry, i) => (
              <li key={i}>
                {entry.actor} · {t(`case.history.${entry.event}`, { defaultValue: '' })}
                {entry.part_id && (
                  <>
                    {' '}
                    ·{' '}
                    <Link to={helpPath(request.id, entry.part_id)}>
                      {request.parts.find((part) => part.id === entry.part_id)?.title ||
                        t('case.task')}
                    </Link>
                  </>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
