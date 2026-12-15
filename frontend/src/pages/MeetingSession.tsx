import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { MeetingDateFields } from '../components/MeetingStart';
import { todayForMeeting } from '../utils/meetingDate';
import {
  forgetMeetingRequest,
  newMeetingKey,
  pendingMeetingRequest,
  rememberMeetingRequest,
} from '../utils/meetingRequest';
import { useAuth } from '../hooks/useAuth';
import { useMeetingDraft } from '../hooks/useMeetingDraft';
import {
  meetingSessions,
  type QuestionStatus,
  type Session,
  type SessionCreate,
  type SessionQuestion,
} from '../services/meetingSessions';
import { apiErrorMessage } from '../utils/apiError';
import { joinPathFor } from '../utils/returnUrl';
import './MeetingSession.css';

const STATUS: Record<QuestionStatus, string> = {
  open: 'Не обсуждали',
  answered: 'Ответили',
  revisit: 'Вернуться',
};
const GROUPS: { status: QuestionStatus; title: string }[] = [
  { status: 'answered', title: 'Ответили' },
  { status: 'open', title: 'Не успели' },
  { status: 'revisit', title: 'Вернуться' },
];

function titleOf(session: Session) {
  return session.title || 'Личная встреча';
}

function showDate(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('ru');
}

function SignInForMeeting() {
  const { pathname } = useLocation();
  return (
    <p>
      Личные встречи доступны после входа. <Link to={joinPathFor(pathname)}>Войти</Link>
    </p>
  );
}

export function MyMeetings() {
  const user = useAuth((state) => state.user);
  if (!user) return <SignInForMeeting />;
  return <MeetingList key={user.id} />;
}

function MeetingList() {
  const [list, setList] = useState<Session[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void meetingSessions
      .list()
      .then((items) => {
        if (active) setList(items);
      })
      .catch((failure) => {
        if (active) setError(apiErrorMessage(failure, 'Не удалось загрузить встречи'));
      });
    return () => {
      active = false;
    };
  }, []);
  return (
    <div className="meeting-session">
      <Link to="/mine">← Моё</Link>
      <h1>Мои встречи</h1>
      {error && <p role="alert">{error}</p>}
      {!list && !error && <p role="status">Загрузка…</p>}
      {list?.length === 0 && <p>Откройте программу и нажмите «Провести занятие».</p>}
      {list && list.length > 0 && (
        <ul className="meeting-history">
          {list.map((session) => (
            <li key={session.id}>
              <Link to={`/mine/meetings/${session.id}`}>{titleOf(session)}</Link>
              <span>
                {[
                  showDate(session.date),
                  session.group_name,
                  session.finished_at ? 'Завершена' : 'Начата',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function MeetingSession() {
  const user = useAuth((state) => state.user);
  const { id } = useParams();
  if (!user) return <SignInForMeeting />;
  return <LoadMeeting key={`${user.id}-${id}`} id={Number(id)} owner={user.id} />;
}

function LoadMeeting({ id, owner }: { id: number; owner: number }) {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void meetingSessions
      .get(id)
      .then((value) => {
        if (active) setSession(value);
      })
      .catch((failure) => {
        if (active) setError(apiErrorMessage(failure, 'Не удалось открыть встречу'));
      });
    return () => {
      active = false;
    };
  }, [id]);
  if (error)
    return (
      <div className="error-state">
        <p role="alert">{error}</p>
        <Link to="/mine/meetings">Мои встречи</Link>
      </div>
    );
  if (!session)
    return (
      <p className="loading-state" role="status">
        Загрузка…
      </p>
    );
  return <MeetingSheet initial={session} owner={owner} />;
}

function EditableQuestion({
  question,
  number,
  parentNumber,
  sources,
  onChange,
  onAdd,
  onDelete,
  onBlur,
}: {
  question: SessionQuestion;
  number: number;
  parentNumber: number;
  sources: Session['sources'];
  onChange: (change: Partial<SessionQuestion>, immediate?: boolean) => void;
  onAdd: () => void;
  onDelete: () => void;
  onBlur: () => void;
}) {
  const [edited, setEdited] = useState<string | null>(null);
  const label = `Вопрос ${number}`;
  return (
    <article className="meeting-question-card" data-status={question.status}>
      <div className="meeting-controls">
        <h3>{label}</h3>
        <select
          aria-label={`${label} · Статус`}
          value={question.status}
          onChange={(e) => onChange({ status: e.target.value as QuestionStatus }, true)}
        >
          {Object.entries(STATUS).map(([status, name]) => (
            <option key={status} value={status}>
              {name}
            </option>
          ))}
        </select>
      </div>
      {parentNumber > 0 && <p className="meeting-meta">К вопросу {parentNumber}</p>}
      {question.carried_from_session_id && (
        <Link className="meeting-meta" to={`/mine/meetings/${question.carried_from_session_id}`}>
          С прошлой встречи
        </Link>
      )}
      <p className="meeting-text">{question.text || 'Вопрос программы недоступен'}</p>
      {sources
        ?.filter((item) => question.item_ids?.includes(item.id))
        .map((item) => (
          <Link key={item.id} className="meeting-source" to={item.path}>
            {item.title}
          </Link>
        ))}
      {edited !== null && (
        <div className="meeting-edit">
          <label>
            Формулировка <textarea value={edited} onChange={(e) => setEdited(e.target.value)} />
          </label>
          <div className="meeting-controls">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!edited.trim()}
              onClick={() => {
                onChange({ text: edited.trim() }, true);
                setEdited(null);
              }}
            >
              Сохранить вопрос
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setEdited(null)}
            >
              Отмена
            </button>
          </div>
        </div>
      )}
      <details className="meeting-answer">
        <summary>Ответ, страницы и затруднения</summary>
        <label>
          К чему пришли{' '}
          <textarea
            value={question.answer}
            onChange={(e) => onChange({ answer: e.target.value })}
            onBlur={onBlur}
          />
        </label>
        <label>
          Номера страниц или ссылки{' '}
          <input
            value={question.page_refs}
            onChange={(e) => onChange({ page_refs: e.target.value })}
            onBlur={onBlur}
          />
        </label>
        <label>
          Что вызвало затруднение{' '}
          <textarea
            value={question.difficulty}
            onChange={(e) => onChange({ difficulty: e.target.value })}
            onBlur={onBlur}
          />
        </label>
      </details>
      <div className="meeting-controls meeting-question-actions">
        <button type="button" className="btn btn-secondary btn-sm" onClick={onAdd}>
          Добавить уточнение
        </button>
        {!question.source_question_id && edited === null && (
          <>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setEdited(question.text)}
            >
              Изменить вопрос
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onDelete}>
              Удалить вопрос
            </button>
          </>
        )}
      </div>
      <div className="meeting-print-only">
        <p>{STATUS[question.status]}</p>
        <QuestionNotes question={question} />
        <div className="meeting-print-space">Ответ, страницы, затруднения</div>
      </div>
    </article>
  );
}

function QuestionNotes({ question }: { question: SessionQuestion }) {
  return (
    <>
      {question.answer && (
        <p className="meeting-text">
          <strong>К чему пришли</strong> {question.answer}
        </p>
      )}
      {question.page_refs && (
        <p className="meeting-text">
          <strong>Страницы</strong>{' '}
          {question.page_refs.split(/(https?:\/\/[^\s<>]+)/g).map((part, index) =>
            index % 2 === 1 ? (
              <a key={index} href={part} target="_blank" rel="noreferrer">
                {part}
              </a>
            ) : (
              part
            ),
          )}
        </p>
      )}
      {question.difficulty && (
        <p className="meeting-text">
          <strong>Затруднение</strong> {question.difficulty}
        </p>
      )}
    </>
  );
}

function VersionPreview({ questions, notes }: { questions: SessionQuestion[]; notes: string }) {
  return (
    <div className="meeting-version">
      <ol>
        {questions.map((q) => (
          <li key={q.id}>
            <p className="meeting-text">{q.text || 'Вопрос программы недоступен'}</p>
            <p>{STATUS[q.status]}</p>
            <QuestionNotes question={q} />
          </li>
        ))}
      </ol>
      {notes && (
        <p className="meeting-text">
          <strong>К следующей встрече</strong> {notes}
        </p>
      )}
    </div>
  );
}

function MeetingSheet({ initial, owner }: { initial: Session; owner: number }) {
  const { session, draft, status, conflict, edit, flush, resolve } = useMeetingDraft(
    initial,
    owner,
  );
  const [openOnly, setOpenOnly] = useState(false);
  const [results, setResults] = useState(Boolean(initial.finished_at));
  const [parent, setParent] = useState('');
  const [newText, setNewText] = useState('');
  const newQuestion = useRef<HTMLInputElement>(null);
  const numbers = new Map(draft.questions.map((q, index) => [q.id, index + 1]));
  const answered = draft.questions.filter((q) => q.status === 'answered').length;
  const showResults = results || Boolean(session.finished_at);

  function add(event: React.FormEvent) {
    event.preventDefault();
    if (!newText.trim()) return;
    const question: SessionQuestion = {
      id: newMeetingKey(),
      text: newText.trim(),
      status: 'open',
      parent_id: draft.questions.some((question) => question.id === parent) ? parent : undefined,
      answer: '',
      difficulty: '',
      page_refs: '',
    };
    edit((value) => ({ ...value, questions: [...value.questions, question] }), true);
    setNewText('');
    setParent('');
    newQuestion.current?.focus();
  }

  return (
    <div className="meeting-session">
      <div className="meeting-controls meeting-toolbar">
        <Link to="/mine/meetings">← Мои встречи</Link>
        {session.program && (
          <Link to={`${session.program.path}#meeting-${session.meeting_id}`}>К программе</Link>
        )}
      </div>
      <header>
        {session.program_title && <p className="meeting-meta">{session.program_title}</p>}
        <h1>{titleOf(session)}</h1>
        <p className="meeting-meta">
          {[showDate(session.date), session.group_name].filter(Boolean).join(' · ')}
        </p>
      </header>
      <div className="meeting-save" role="status">
        {
          {
            saved: 'Сохранено',
            pending: 'Есть несохранённые изменения',
            saving: 'Сохраняем…',
            offline: 'Нет связи. Изменения пока в этой вкладке.',
            error: 'Не удалось сохранить изменения',
            conflict: 'В другой вкладке есть сохранённые изменения',
          }[status]
        }
        {(status === 'offline' || status === 'error') && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void flush()}>
            Повторить сохранение
          </button>
        )}
      </div>
      {conflict && (
        <section className="meeting-conflict" aria-label="Сверка изменений">
          <h2>Сверьте две версии</h2>
          <div className="meeting-columns">
            <div>
              <h3>В этой вкладке</h3>
              <VersionPreview questions={draft.questions} notes={draft.next_notes} />
            </div>
            <div>
              <h3>На сервере</h3>
              <VersionPreview questions={conflict.questions} notes={conflict.next_notes} />
            </div>
          </div>
          <div className="meeting-controls">
            <button type="button" className="btn btn-primary" onClick={() => resolve(true)}>
              Сохранить версию этой вкладки
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => resolve(false)}>
              Открыть версию с сервера
            </button>
          </div>
        </section>
      )}
      <div className="meeting-controls meeting-toolbar">
        {!session.finished_at && (
          <>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              aria-pressed={!showResults}
              onClick={() => setResults(false)}
            >
              Обсуждение
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              aria-pressed={showResults}
              onClick={() => setResults(true)}
            >
              Итоги встречи
            </button>
          </>
        )}
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => window.print()}>
          {showResults ? 'Распечатать итоги' : 'Распечатать лист'}
        </button>
        {!session.finished_at && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={draft.finish || Boolean(conflict)}
            onClick={() => edit((value) => ({ ...value, finish: true }), true)}
          >
            Завершить встречу
          </button>
        )}
      </div>
      <div className="meeting-controls meeting-count">
        <strong>
          Ответили на {answered} из {draft.questions.length}
        </strong>
        <span>Открыто {draft.questions.length - answered}</span>
        {!showResults && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            aria-pressed={openOnly}
            onClick={() => setOpenOnly(!openOnly)}
          >
            {openOnly ? 'Показать все' : 'Только открытые'}
          </button>
        )}
      </div>
      {showResults ? (
        <MeetingResults
          session={session}
          questions={draft.questions}
          notes={draft.next_notes}
          canCarry={status === 'saved' && Boolean(session.finished_at)}
          owner={owner}
        />
      ) : (
        <div className="meeting-columns">
          <section aria-label="Вопросы встречи">
            {draft.questions.map((question, index) =>
              !openOnly || question.status !== 'answered' ? (
                <EditableQuestion
                  key={question.id}
                  question={question}
                  number={index + 1}
                  parentNumber={numbers.get(question.parent_id ?? '') ?? 0}
                  sources={session.sources}
                  onChange={(change, immediate) =>
                    edit(
                      (value) => ({
                        ...value,
                        questions: value.questions.map((q) =>
                          q.id === question.id ? { ...q, ...change } : q,
                        ),
                      }),
                      immediate,
                    )
                  }
                  onAdd={() => {
                    setParent(question.id);
                    newQuestion.current?.focus();
                  }}
                  onDelete={() => {
                    if (!window.confirm('Удалить дополнительный вопрос и записи к нему?')) return;
                    if (parent === question.id) setParent('');
                    edit(
                      (value) => ({
                        ...value,
                        questions: value.questions
                          .filter((q) => q.id !== question.id)
                          .map((q) =>
                            q.parent_id === question.id ? { ...q, parent_id: undefined } : q,
                          ),
                      }),
                      true,
                    );
                  }}
                  onBlur={() => void flush()}
                />
              ) : null,
            )}
            {openOnly && answered === draft.questions.length && <p>Открытых вопросов нет.</p>}
          </section>
          <aside>
            <section className="meeting-work-panel">
              <h2>Дополнительные вопросы</h2>
              <form onSubmit={add}>
                <label>
                  Новый вопрос
                  <input
                    required
                    ref={newQuestion}
                    value={newText}
                    maxLength={1000}
                    onChange={(e) => setNewText(e.target.value)}
                  />
                </label>
                <label>
                  К чему относится
                  <select value={parent} onChange={(e) => setParent(e.target.value)}>
                    <option value="">Ко всей встрече</option>
                    {draft.questions.map((q, index) => (
                      <option key={q.id} value={q.id}>
                        К вопросу {index + 1}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="submit" className="btn btn-primary btn-sm">
                  Добавить вопрос
                </button>
              </form>
            </section>
            <section className="meeting-work-panel">
              <h2>К следующей встрече</h2>
              <label>
                Что проверить и кто возьмёт
                <textarea
                  value={draft.next_notes}
                  onBlur={() => void flush()}
                  onChange={(e) => edit((value) => ({ ...value, next_notes: e.target.value }))}
                />
              </label>
              <p className="meeting-print-only meeting-text">{draft.next_notes}</p>
            </section>
            {Boolean(session.sources?.length) && (
              <section className="meeting-work-panel">
                <h2>Тексты</h2>
                <ul>
                  {session.sources?.map((item) => (
                    <li key={item.id}>
                      <Link to={item.path}>{item.title}</Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}

function MeetingResults({
  session,
  questions,
  notes,
  canCarry,
  owner,
}: {
  session: Session;
  questions: SessionQuestion[];
  notes: string;
  canCarry: boolean;
  owner: number;
}) {
  const requestKey = `meeting-carry:${owner}:${session.id}`;
  const [retry, setRetry] = useState<SessionCreate | null>(() => {
    const previous = pendingMeetingRequest(requestKey);
    return previous?.from_revision === session.revision ? previous : null;
  });
  const [selected, setSelected] = useState<string[]>(retry?.carry_ids ?? []);
  const [preview, setPreview] = useState(false);
  const [planning, setPlanning] = useState(Boolean(retry));
  const [date, setDate] = useState(() => retry?.date ?? todayForMeeting());
  const [group, setGroup] = useState(retry?.group_name ?? session.group_name);
  const [meeting, setMeeting] = useState(retry?.meeting_id ?? session.meeting_id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const chosen = questions.filter(
    (q) => selected.includes(q.id) && q.status !== 'answered' && q.text,
  );
  const target = session.program?.meetings.find(({ id }) => id === meeting);
  const publicLink =
    session.program?.public && target
      ? `${window.location.origin}${session.program.path}#meeting-${target.id}`
      : '';
  const previewText = [
    ...chosen.map((q, index) => `${index + 1}. ${q.text}`),
    ...(publicLink ? [publicLink] : []),
  ].join('\n\n');

  async function carry(event: React.FormEvent) {
    event.preventDefault();
    if (!target || chosen.length === 0) return;
    setBusy(true);
    setError('');
    const values = {
      meeting_id: meeting,
      date,
      group_name: group,
      from_session_id: session.id,
      from_revision: session.revision,
      carry_ids: chosen.map((q) => q.id),
    };
    const input = rememberMeetingRequest(requestKey, retry, values);
    setRetry(input);
    try {
      const result = await meetingSessions.create(input);
      forgetMeetingRequest(requestKey);
      navigate(`/mine/meetings/${result.id}`);
    } catch (failure) {
      setError(apiErrorMessage(failure, 'Не удалось перенести вопросы. Попробуйте ещё раз.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="meeting-results" aria-label="Итоги встречи">
      <h2>Итоги встречи</h2>
      {GROUPS.map(({ status, title }) => (
        <section key={status}>
          <h3>{title}</h3>
          {questions.filter((q) => q.status === status).length === 0 && (
            <p>В этом разделе пока нет вопросов.</p>
          )}
          {questions.map((q, index) =>
            q.status !== status ? null : (
              <article key={q.id} className="meeting-question-card" data-status={status}>
                <h4>Вопрос {index + 1}</h4>
                <p className="meeting-text">{q.text || 'Вопрос программы недоступен'}</p>
                <QuestionNotes question={q} />
                {status !== 'answered' && q.text && (
                  <label className="meeting-carry">
                    <input
                      type="checkbox"
                      checked={selected.includes(q.id)}
                      aria-label={`На следующую встречу · Вопрос ${index + 1}`}
                      onChange={(e) =>
                        setSelected(
                          e.target.checked
                            ? [...selected, q.id]
                            : selected.filter((id) => id !== q.id),
                        )
                      }
                    />{' '}
                    На следующую встречу
                  </label>
                )}
              </article>
            ),
          )}
        </section>
      ))}
      {notes && (
        <section>
          <h3>К следующей встрече</h3>
          <p className="meeting-text">{notes}</p>
        </section>
      )}
      <div className="meeting-controls meeting-result-actions">
        {session.program && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={chosen.length === 0 || !canCarry}
            onClick={() => setPlanning(!planning)}
          >
            Продолжить на следующей встрече
          </button>
        )}
        <button
          type="button"
          className="btn btn-secondary"
          disabled={chosen.length === 0}
          onClick={() => setPreview(!preview)}
        >
          Скопировать вопросы к следующей встрече
        </button>
      </div>
      {planning && session.program && (
        <form className="meeting-start-form" onSubmit={(event) => void carry(event)}>
          <label>
            Занятие
            <select required value={meeting} onChange={(e) => setMeeting(Number(e.target.value))}>
              {!target && (
                <option value={meeting} disabled>
                  Выберите занятие
                </option>
              )}
              {session.program.meetings.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          </label>
          <MeetingDateFields date={date} group={group} onDate={setDate} onGroup={setGroup} />
          <button
            type="submit"
            className="btn btn-primary"
            disabled={!target || busy || chosen.length === 0}
          >
            Создать следующую встречу
          </button>
          {error && <p role="alert">{error}</p>}
        </form>
      )}
      {preview && (
        <div className="meeting-copy">
          <label>
            Текст для участников <textarea readOnly value={previewText} rows={6} />
          </label>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={chosen.length === 0}
            onClick={() => {
              void navigator.clipboard.writeText(previewText).then(
                () => toast.success('Вопросы скопированы'),
                () => toast.error('Не удалось скопировать. Выделите текст и скопируйте вручную.'),
              );
            }}
          >
            Скопировать текст
          </button>
        </div>
      )}
    </section>
  );
}
