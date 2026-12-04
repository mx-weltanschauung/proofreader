import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ManualStarterToggle } from '../components/ManualProofreadingLinks';
import { ScanViewer } from '../components/ScanViewer';
import { canEdit, useAuth } from '../hooks/useAuth';
import {
  manualChapterPath,
  manualProofreading,
  manualTaskPath,
  type ManualBoard,
  type ManualSubmission,
  type ManualTask,
} from '../services/manualProofreading';
import { apiErrorMessage } from '../utils/apiError';
import { chapterPath, numericId, pagePath } from '../utils/paths';
import { joinPathFor } from '../utils/returnUrl';
import { manualTaskStatus, pageLabel } from '../utils/manualProofreadingLabels';

const ManualProofreadingEditor = lazy(() => import('../components/ManualProofreadingEditor'));

export default function ManualProofreading() {
  const { taskId, chapterId } = useParams();
  const { isAuthenticated, user } = useAuth();
  const location = useLocation();

  if (!isAuthenticated) {
    return (
      <main className="manual-proofreading">
        <h1>Ручная вычитка</h1>
        <p>Войдите или запишитесь в&nbsp;читальню, чтобы участвовать в&nbsp;сверке.</p>
        <Link className="btn btn-primary" to={joinPathFor(location.pathname, location.search)}>
          Записаться
        </Link>
      </main>
    );
  }
  if (taskId) return <TaskScreen key={taskId} id={Number(taskId)} editor={canEdit(user)} />;
  if (chapterId) {
    return <ChapterBoard key={chapterId} id={numericId(chapterId) ?? 0} editor={canEdit(user)} />;
  }
  return <Starter />;
}

function Starter() {
  const navigate = useNavigate();
  const [attempt, setAttempt] = useState(0);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let cancelled = false;
    manualProofreading.claim().then(
      (task) => {
        if (cancelled) return;
        if (task) navigate(manualTaskPath(task.id), { replace: true });
        else setMessage('Сейчас подходящих полос нет.');
      },
      (err: unknown) => {
        if (!cancelled) setMessage(apiErrorMessage(err, 'Не удалось получить полосу'));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt, navigate]);

  return (
    <main className="manual-proofreading">
      <h1>Вычитать одну страницу</h1>
      <p role="status">{message || 'Ищем свободную полосу со сканом…'}</p>
      <div className="manual-actions">
        {message && (
          <button
            className="btn btn-secondary"
            onClick={() => {
              setMessage('');
              setAttempt((value) => value + 1);
            }}
          >
            Попробовать снова
          </button>
        )}
        <Link to="/mine">Моё</Link>
      </div>
    </main>
  );
}

const activityLabels: Record<ManualBoard['pages'][number]['activity'], string> = {
  free: 'Свободна',
  taken: 'Взята',
  editor: 'Ждёт редактора',
  question: 'Нужно второе чтение',
  checked: 'Сверена',
  previously_checked: 'Ранее вычитана',
  unavailable: 'Сверка недоступна',
};

function ChapterBoard({ id, editor }: { id: number; editor: boolean }) {
  const [board, setBoard] = useState<ManualBoard>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);
  const navigate = useNavigate();

  useEffect(() => {
    let cancelled = false;
    manualProofreading.board(id).then(
      (result) => {
        if (!cancelled) setBoard(result);
      },
      (error: unknown) => {
        if (!cancelled) setNotice(apiErrorMessage(error, 'Не удалось открыть список полос'));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [id, revision]);

  async function claim() {
    setBusy(true);
    setNotice('');
    try {
      const task = await manualProofreading.claim(id);
      if (task) navigate(manualTaskPath(task.id));
      else setNotice('Сейчас свободных полос с доступным сканом нет.');
    } catch (error) {
      setNotice(apiErrorMessage(error, 'Не удалось получить полосу'));
    } finally {
      setBusy(false);
      setRevision((value) => value + 1);
    }
  }

  const own = board?.pages.find((page) => page.own);
  return (
    <main className="manual-proofreading">
      {board && <Link to={chapterPath({ id: board.work_id }, { id })}>К&nbsp;главе</Link>}
      <h1>Вычитка главы{board ? ` «${board.title}»` : ''}</h1>
      {notice && <p role="status">{notice}</p>}
      {!board && !notice && <p>Загрузка…</p>}
      {board && (
        <>
          <div className="manual-actions">
            {own?.task_id ? (
              <Link className="btn btn-primary" to={manualTaskPath(own.task_id)}>
                Продолжить сверку
              </Link>
            ) : (
              <button className="btn btn-primary" disabled={busy} onClick={() => void claim()}>
                Взять свободную полосу
              </button>
            )}
            <button
              className="btn btn-secondary"
              onClick={() => {
                setNotice('');
                setRevision((value) => value + 1);
              }}
            >
              Обновить список
            </button>
            <Link to="/mine">Моё</Link>
          </div>
          {editor && <ManualStarterToggle target="chapter" id={id} />}
          <ul className="manual-list">
            {board.pages.map((page) => (
              <li key={page.page_id}>
                <Link to={pagePath({ id: board.work_id }, page.page_number)}>
                  {pageLabel(page.page_number, board.page_offset)}
                </Link>
                <span>{page.own ? 'Взята вами' : activityLabels[page.activity]}</span>
                {page.pending > 0 && <span>На&nbsp;рассмотрении: {page.pending}</span>}
                {page.checked_version && (
                  <span>
                    Сверена версия {page.checked_version}
                    {page.stale && ` · Версия ${page.current_version} требует новой сверки`}
                  </span>
                )}
                {page.task_id && <Link to={manualTaskPath(page.task_id)}>Продолжить</Link>}
                {page.question_id && (
                  <Link to={manualTaskPath(page.question_id)}>
                    {page.question_stale ? 'Спорная строка прежней версии' : 'Спорная строка'}
                  </Link>
                )}
                {page.result_id && page.result_id !== page.question_id && (
                  <Link to={manualTaskPath(page.result_id)}>Результат сверки</Link>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}

function TaskScreen({ id, editor }: { id: number; editor: boolean }) {
  const [task, setTask] = useState<ManualTask>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let cancelled = false;
    manualProofreading.task(id).then(
      (result) => {
        if (!cancelled) setTask(result);
      },
      (err: unknown) => {
        if (!cancelled) setError(apiErrorMessage(err, 'Не удалось открыть сверку'));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [id, revision]);

  const reload = () => {
    setError('');
    setTask(undefined);
    setRevision((value) => value + 1);
  };

  if (!task) return <main className="manual-proofreading">{error || 'Загрузка…'}</main>;
  return (
    <main className="manual-proofreading">
      <Link to={pagePath({ id: task.work_id }, task.page_number)}>{task.work_title}</Link>
      <h1>{pageLabel(task.page_number, task.page_offset)}</h1>
      {task.state === 'active' ? (
        <ActiveTask task={task} reload={reload} onSubmit={setTask} />
      ) : (
        <TaskResult task={task} editor={editor} reload={reload} onChange={setTask} />
      )}
    </main>
  );
}

type LoadedScan = 'loading' | 'ready' | 'failed';

function ComparisonScan({
  task,
  onState,
}: {
  task: ManualTask;
  onState: (state: LoadedScan) => void;
}) {
  return (
    <section
      className="manual-scan"
      onLoadCapture={(event) => {
        if (event.target instanceof HTMLImageElement && event.target.naturalWidth) onState('ready');
      }}
      onErrorCapture={(event) => {
        if (event.target instanceof HTMLImageElement) onState('failed');
      }}
    >
      <h2>Скан страницы</h2>
      {task.scan_url ? (
        <ScanViewer src={task.scan_url} alt={pageLabel(task.page_number, task.page_offset)} />
      ) : (
        <p>Скан недоступен.</p>
      )}
    </section>
  );
}

function readDraft(key: string, initial: string) {
  try {
    const saved = localStorage.getItem(key);
    if (saved) return JSON.parse(saved) as { text: string; note: string };
  } catch {
    // Сверку можно продолжить и в браузере с отключённым хранилищем.
  }
  return { text: initial, note: '' };
}

function ActiveTask({
  task,
  reload,
  onSubmit,
}: {
  task: ManualTask;
  reload: () => void;
  onSubmit: (task: ManualTask) => void;
}) {
  const original = task.markdown ?? '';
  const key = `manual-proofreading:${task.id}:${task.current_sha256}`;
  const [draft, setDraft] = useState(() => readDraft(key, original));
  const [mode, setMode] = useState<'compare' | 'question'>('compare');
  const [selection, setSelection] = useState<{ start: number; end: number }>();
  const [reading, setReading] = useState('');
  const [question, setQuestion] = useState('');
  const [scan, setScan] = useState<LoadedScan>(task.scan_url ? 'loading' : 'failed');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const textArea = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    try {
      if (draft.text === original && !draft.note) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(draft));
    } catch {
      // Ошибка браузерного хранилища не мешает отправке формы.
    }
  }, [draft, key, original]);

  function markLine() {
    const area = textArea.current;
    if (!area) return;
    const value = area.value;
    const cursor = area.selectionStart;
    const hasSelection = cursor !== area.selectionEnd;
    const start = hasSelection ? cursor : value.slice(0, cursor).lastIndexOf('\n') + 1;
    const nextBreak = value.indexOf('\n', cursor);
    const end = hasSelection ? area.selectionEnd : nextBreak === -1 ? value.length : nextBreak;
    const line = value.slice(start, end);
    if (!line.trim() || Array.from(line).length > 1000 || line.includes('\n')) {
      setError('Поставьте курсор в спорной строке или выделите часть одной строки.');
      return;
    }
    // textarea показывает CRLF как один перевод строки и считает позиции в UTF-16.
    let displayedOffset = 0;
    let offset = 0;
    let sourceStart = 0;
    for (const [part] of original.matchAll(/\r\n|[\s\S]/gu)) {
      if (displayedOffset === start) sourceStart = offset;
      if (displayedOffset >= end) break;
      displayedOffset += part === '\r\n' ? 1 : part.length;
      offset += part === '\r\n' ? 2 : 1;
    }
    setError('');
    setSelection({ start: sourceStart, end: offset });
    setReading(line);
  }

  async function submit(input: ManualSubmission) {
    setBusy(true);
    setError('');
    try {
      const result = await manualProofreading.submit(task, input);
      try {
        localStorage.removeItem(key);
      } catch {
        /* Хранилище браузера отключено. */
      }
      if (result.state === 'question') reload();
      else onSubmit(result);
    } catch (err) {
      setError(apiErrorMessage(err, 'Связь прервалась. Попробуйте отправить ещё раз.'));
    } finally {
      setBusy(false);
    }
  }

  const ready = !busy && scan === 'ready';
  return (
    <>
      {task.chapter_id && (
        <Link to={manualChapterPath(task.chapter_id)}>К&nbsp;списку полос главы</Link>
      )}
      <p>
        Сверьте текст со&nbsp;сканом. Например, распознавание могло заменить «1918» на&nbsp;«1913».
      </p>
      <p>Версия текста {task.current_version}</p>
      <div className="manual-comparison">
        <section>
          {mode === 'compare' ? (
            <>
              <Suspense fallback={<p role="status">Загружаем редактор…</p>}>
                <ManualProofreadingEditor
                  value={draft.text}
                  disabled={busy}
                  onChange={(text) => setDraft((current) => ({ ...current, text }))}
                />
              </Suspense>
              <label>
                Пояснение к&nbsp;исправлению
                <textarea
                  rows={2}
                  maxLength={2000}
                  value={draft.note}
                  disabled={busy}
                  onChange={(event) => setDraft({ ...draft, note: event.target.value })}
                />
              </label>
            </>
          ) : (
            <>
              <label>
                Текст страницы
                <textarea ref={textArea} rows={16} value={original} readOnly />
              </label>
              <p>
                Выделите фрагмент или поставьте курсор в&nbsp;спорную строку. Нажмите «Отметить
                строку».
              </p>
              <button className="btn btn-secondary" disabled={!ready} onClick={markLine}>
                Отметить строку
              </button>
              {selection && (
                <>
                  <label>
                    Как вы читаете эту строку
                    <input
                      value={reading}
                      maxLength={1000}
                      onChange={(event) => setReading(event.target.value)}
                    />
                  </label>
                  <label>
                    Вопрос о&nbsp;строке
                    <textarea
                      rows={2}
                      value={question}
                      maxLength={500}
                      onChange={(event) => setQuestion(event.target.value)}
                    />
                  </label>
                  <button
                    className="btn btn-primary"
                    disabled={!ready || !reading.trim() || !question.trim()}
                    onClick={() =>
                      void submit({ action: 'question', ...selection, question, reading })
                    }
                  >
                    Позвать второго читателя
                  </button>
                </>
              )}
            </>
          )}
        </section>
        <ComparisonScan task={task} onState={setScan} />
      </div>
      {scan === 'failed' && (
        <p role="status">Не удалось загрузить скан. Обновите страницу или освободите полосу.</p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="manual-actions">
        {mode === 'compare' ? (
          <>
            <button
              className="btn btn-primary"
              disabled={!ready || draft.text === original || !draft.text.trim()}
              onClick={() =>
                void submit({ action: 'correct', proposed_markdown: draft.text, note: draft.note })
              }
            >
              Отправить исправление
            </button>
            <button
              className="btn btn-secondary"
              disabled={!ready || draft.text !== original}
              onClick={() => void submit({ action: 'clean' })}
            >
              Сверил, расхождений нет
            </button>
          </>
        ) : null}
        {task.chapter_id && (
          <button
            className="btn btn-secondary"
            disabled={busy}
            onClick={() => {
              setError('');
              setMode(mode === 'compare' ? 'question' : 'compare');
            }}
          >
            {mode === 'compare' ? 'Есть спорная строка' : 'Вернуться к тексту'}
          </button>
        )}
        <button
          className="btn btn-secondary"
          disabled={busy}
          onClick={() => void submit({ action: task.chapter_id ? 'release' : 'skip' })}
        >
          {task.chapter_id ? 'Освободить полосу' : 'Пропустить страницу'}
        </button>
        {(scan === 'failed' || error) && (
          <button className="btn btn-secondary" disabled={busy} onClick={reload}>
            Обновить задание
          </button>
        )}
      </div>
    </>
  );
}

function TaskResult({
  task,
  editor,
  reload,
  onChange,
}: {
  task: ManualTask;
  editor: boolean;
  reload: () => void;
  onChange: (task: ManualTask) => void;
}) {
  const [reading, setReading] = useState('');
  const [scan, setScan] = useState<LoadedScan>(task.scan_url ? 'loading' : 'failed');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const linkField = useRef<HTMLInputElement>(null);

  async function act(change: () => Promise<ManualTask>) {
    setNotice('');
    setBusy(true);
    try {
      onChange(await change());
    } catch (error) {
      setNotice(apiErrorMessage(error, 'Не удалось сохранить ответ'));
    } finally {
      setBusy(false);
    }
  }

  const isQuestion = task.state === 'question';
  const canDecide = editor && !task.selected && Boolean(task.second_reading);
  const canAnswer =
    !task.own && !task.stale && !task.second_reading && !task.selected && !task.line_private;
  const share = ['clean', 'suggested', 'question'].includes(task.state);
  const resultURL = new URL(manualTaskPath(task.id), window.location.origin).href;
  return (
    <>
      <p role="status">{manualTaskStatus(task)}</p>
      {task.base_version && (
        <p>
          {isQuestion ? 'Спорная строка' : 'Сверка'} в&nbsp;версии {task.base_version}.
        </p>
      )}
      {task.result_version && task.result_version !== task.base_version && (
        <p>Сверена версия {task.result_version}.</p>
      )}
      {task.stale && <p>Текущая версия {task.current_version} требует новой сверки.</p>}
      {isQuestion && task.line_private && (
        <p>Материалы прежней версии доступны участникам сверки и&nbsp;редактору.</p>
      )}
      {isQuestion && !task.line_private && (
        <div className="manual-comparison">
          <section aria-labelledby="manual-disputed-line">
            <h2 id="manual-disputed-line" tabIndex={-1}>
              Спорная строка
            </h2>
            <pre className="manual-line">
              {task.line_before}
              <mark>{task.original}</mark>
              {task.line_after}
            </pre>
            <p>{task.question}</p>
            <dl className="manual-readings">
              <dt>Первое чтение</dt>
              <dd>
                <pre>{task.first_reading}</pre>
              </dd>
              {task.second_reading && (
                <>
                  <dt>Второе чтение</dt>
                  <dd>
                    <pre>{task.second_reading}</pre>
                  </dd>
                </>
              )}
              {task.selected && (
                <>
                  <dt>Редактор выбрал</dt>
                  <dd>
                    <pre>{task.selected === 1 ? task.first_reading : task.second_reading}</pre>
                  </dd>
                </>
              )}
            </dl>
            {task.historical && (
              <p>
                Решение относится к&nbsp;версии {task.base_version}. Текущий текст ждёт новой
                сверки.
              </p>
            )}
            {canAnswer && (
              <>
                <label>
                  Как вы читаете эту строку
                  <input
                    value={reading}
                    maxLength={1000}
                    onChange={(event) => setReading(event.target.value)}
                  />
                </label>
                <button
                  className="btn btn-primary"
                  disabled={busy || scan !== 'ready' || !reading.trim()}
                  onClick={() => void act(() => manualProofreading.answer(task.id, reading))}
                >
                  Отправить второе чтение
                </button>
              </>
            )}
            {canDecide && (
              <div className="manual-actions">
                {([1, 2] as const).map((choice) => (
                  <button
                    key={choice}
                    className="btn btn-primary"
                    disabled={busy || scan !== 'ready'}
                    onClick={() =>
                      void act(() => manualProofreading.decide(task.id, choice, task.stale))
                    }
                  >
                    {choice === 1 ? 'Выбрать первое' : 'Выбрать второе'}
                    {task.stale ? ' для прежней версии' : ''}
                  </button>
                ))}
              </div>
            )}
            {notice && <p role="alert">{notice}</p>}
            {!task.selected && (
              <button className="btn btn-secondary" disabled={busy} onClick={reload}>
                Обновить спорную строку
              </button>
            )}
          </section>
          <ComparisonScan task={task} onState={setScan} />
        </div>
      )}
      <div className="manual-actions">
        <Link className="btn btn-secondary" to="/mine">
          Моё
        </Link>
        {task.chapter_id ? (
          <Link className="btn btn-secondary" to={manualChapterPath(task.chapter_id)}>
            К&nbsp;списку полос главы
          </Link>
        ) : (
          <Link className="btn btn-secondary" to="/proofread/one">
            Вычитать ещё страницу
          </Link>
        )}
        {editor && isQuestion && <Link to="/suggestions/queue">К&nbsp;очереди предложений</Link>}
      </div>
      {share && (
        <div className="manual-share">
          <label htmlFor="manual-share-link">
            {isQuestion ? 'Ссылка на спорную строку' : 'Ссылка на результат'}
          </label>
          <input id="manual-share-link" readOnly value={resultURL} ref={linkField} />
          <button
            className="btn btn-secondary"
            onClick={() => {
              linkField.current?.select();
              if (navigator.clipboard)
                void navigator.clipboard.writeText(resultURL).then(
                  () => setCopied(true),
                  () => setCopied(false),
                );
            }}
          >
            {copied ? 'Ссылка скопирована' : 'Копировать ссылку'}
          </button>
        </div>
      )}
    </>
  );
}
