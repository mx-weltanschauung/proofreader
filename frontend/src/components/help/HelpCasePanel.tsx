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
          (start && end ? `С. ${start === end ? start : `${start}–${end}`}` : request.title),
        key: i,
        manualLink: task.manual_task_id ? manualTaskPath(task.manual_task_id) : '',
      };
    }),
  );
  const [nextKey, setNextKey] = useState(tasks.length);
  const [error, setError] = useState('');

  function edit(key: number, change: Partial<TaskDraft>) {
    setTasks((items) => items.map((item) => (item.key === key ? { ...item, ...change } : item)));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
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
          setError('Скопируйте ссылку с экрана спорной строки в ручной вычитке');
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
        Образец записи (необязательно)
        <textarea
          value={sample}
          onChange={(event) => setSample(event.target.value)}
          rows={2}
          maxLength={2000}
          placeholder="Название статьи · Автор · Год, номер · Страницы"
        />
      </label>
      {tasks.map((task, i) => (
        <fieldset className="help-form" key={task.key}>
          <legend>Задача {i + 1}</legend>
          <label>
            Название задачи
            <input
              aria-label={`Название задачи ${i + 1}`}
              required
              maxLength={160}
              value={task.title}
              onChange={(event) => edit(task.key, { title: event.target.value })}
            />
          </label>
          <label>
            Условие приёмки
            <textarea
              aria-label={`Условие приёмки задачи ${i + 1}`}
              required
              maxLength={1000}
              rows={2}
              value={task.acceptance}
              onChange={(event) => edit(task.key, { acceptance: event.target.value })}
            />
          </label>
          <label>
            <span id={`case-kind-${task.key}`}>Вид помощи</span>
            <select
              aria-labelledby={`case-kind-${task.key}`}
              value={task.kind}
              onChange={(event) => {
                const kind = event.target.value as HelpKind;
                edit(task.key, { kind, ...(kind !== 'proofread' ? { manualLink: '' } : {}) });
              }}
            >
              {Object.entries(HELP_KINDS).map(([key, title]) => (
                <option key={key} value={key}>
                  {title}
                </option>
              ))}
            </select>
          </label>
          {task.kind === 'proofread' && (
            <label>
              Ссылка на спорную строку (необязательно)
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
                Убрать задачу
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
            Добавить задачу
          </button>
        )}
        <button className="btn btn-primary btn-sm" disabled={busy}>
          Сохранить задачи
        </button>
        <button className="btn btn-ghost btn-sm" type="button" onClick={onCancel}>
          Отмена
        </button>
      </div>
    </form>
  );
}

const HISTORY: Record<string, string> = {
  case_configured: 'Настроил задачи',
  case_invited: 'Предложил передать ведение',
  case_declined: 'Отказался от ведения',
  case_lead_changed: 'Принял ведение',
  case_assign: 'Назначил исполнителя',
  case_accept: 'Принял результат',
  case_withdraw: 'Отказался от работы',
  case_reopen: 'Открыл задачу снова',
  case_outcome: 'Опубликовал итог',
};

function CaseOutcome({ active }: { active: HelpCase }) {
  return (
    <section aria-labelledby="help-case-outcome">
      <h3 id="help-case-outcome">Итог дела</h3>
      <p className="help-text">{active.outcome}</p>
      {(active.results ?? []).map((result) => (
        <div className="help-offer" key={result.part_id}>
          <strong>{result.title || 'Принятый результат'}</strong>
          <p className="help-text">{result.text}</p>
          <p className="help-line">
            <span>Приёмка: {result.accepted_by}</span>
            {result.printed_page && <span>Печатная страница {result.printed_page}</span>}
            {result.source &&
              (result.source.startsWith('/') ? (
                <Link to={result.source}>Открыть материал результата</Link>
              ) : (
                <a href={result.source} rel="noreferrer">
                  Открыть источник
                </a>
              ))}
          </p>
        </div>
      ))}
      {active.remaining && (
        <p className="help-text">
          <strong>Что осталось.</strong> {active.remaining}
        </p>
      )}
      {active.followup_id && (
        <Link to={helpPath(active.followup_id)}>Просьба по оставшейся работе</Link>
      )}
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
  const [active, setActive] = useState<HelpCase>();
  const [error, setError] = useState('');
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
    setError('');
    try {
      await helpCasesApi.act(request.id, c.revision, action);
      setActive((await helpCasesApi.get(request.id)).data);
      onChanged();
      return true;
    } catch (err) {
      setError(apiErrorMessage(err, 'Не удалось сохранить изменение дела'));
      if (apiErrorStatus(err) === 409) onChanged();
      return false;
    } finally {
      setBusy(false);
    }
  };

  async function follow() {
    setBusy(true);
    setError('');
    try {
      await helpCasesApi.follow(request.id, !c.following);
      setActive((await helpCasesApi.get(request.id)).data);
    } catch (err) {
      setError(apiErrorMessage(err, 'Не удалось изменить подписку'));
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
    <section className="help-card" aria-label="Общее дело">
      {c.is_case && <h2>Общее дело</h2>}
      {c.is_case && <p>Ведущий: {c.leader}</p>}
      {c.sample && (
        <p className="help-text">
          <strong>Образец записи.</strong> {c.sample}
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
            {c.following ? 'Отписаться от дела' : 'Следить за делом'}
          </button>
        )}
        {c.is_leader && open && (
          <>
            <button
              className="btn btn-secondary btn-sm"
              disabled={busy}
              onClick={() => setEditor('tasks')}
            >
              {c.is_case ? 'Изменить задачи' : 'Разбить на задачи'}
            </button>
            {c.is_case && (
              <button
                className="btn btn-secondary btn-sm"
                disabled={busy}
                onClick={() => setEditor('invite')}
              >
                Передать ведение
              </button>
            )}
            {c.is_case && accepted && (
              <button
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={() => setEditor('finish')}
              >
                Подвести итог
              </button>
            )}
          </>
        )}
      </div>
      {c.invitation && (
        <p className="help-line">
          <span>
            {c.invitation.mine
              ? `${c.invitation.sender} предлагает вам вести дело`
              : `Приглашение ждёт ответа от\u00a0${c.invitation.recipient}`}
          </span>
          {c.invitation.mine && (
            <>
              <button
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={() => void act({ action: 'take_lead', invitation_id: c.invitation!.id })}
              >
                Принять ведение
              </button>
              <button
                className="btn btn-ghost btn-sm"
                disabled={busy}
                onClick={() =>
                  void act({ action: 'decline_lead', invitation_id: c.invitation!.id })
                }
              >
                {'Отказаться от ведения'}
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
            Имя участника
            <input name="nickname" required maxLength={64} />
          </label>
          <div className="help-line">
            <button className="btn btn-primary btn-sm" disabled={busy}>
              Пригласить вести дело
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setEditor(undefined)}
            >
              Отмена
            </button>
          </div>
        </form>
      )}
      {open && c.is_leader && editor === 'finish' && (
        <form className="help-form" onSubmit={(event) => submit(event, 'finish')}>
          <label>
            Итог дела
            <textarea name="outcome" required maxLength={4000} rows={3} />
          </label>
          {partial && (
            <label>
              Что осталось выяснить
              <textarea name="remaining" required maxLength={4000} rows={3} />
              <span className="help-meta">
                {
                  'Из оставшихся задач получится новая просьба. Она появится на доске после проверки'
                }
              </span>
            </label>
          )}
          <div className="help-line">
            <button className="btn btn-primary btn-sm" disabled={busy}>
              Опубликовать итог
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setEditor(undefined)}
            >
              Отмена
            </button>
          </div>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {!!c.history?.length && (
        <details>
          <summary>История дела</summary>
          <ul>
            {c.history.map((entry, i) => (
              <li key={i}>
                {entry.actor} · {HISTORY[entry.event]}
                {entry.part_id && (
                  <>
                    {' '}
                    ·{' '}
                    <Link to={helpPath(request.id, entry.part_id)}>
                      {request.parts.find((part) => part.id === entry.part_id)?.title || 'Задача'}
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
