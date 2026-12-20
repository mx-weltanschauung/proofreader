import { TranslationScope } from '../i18n/TranslationScope';
import { useTranslation } from 'react-i18next';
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
  return (
    <TranslationScope namespace="proofreading">
      <ManualProofreadingScreen />
    </TranslationScope>
  );
}

function ManualProofreadingScreen() {
  const { t } = useTranslation('proofreading');
  const { taskId, chapterId } = useParams();
  const { isAuthenticated, user } = useAuth();
  const location = useLocation();

  if (!isAuthenticated) {
    return (
      <main className="manual-proofreading">
        <h1>{t('manual.heading')}</h1>
        <p>{t('manual.joinRequired')}</p>
        <Link className="btn btn-primary" to={joinPathFor(location.pathname, location.search)}>
          {t('manual.join')}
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
  const { t } = useTranslation('proofreading');
  const navigate = useNavigate();
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<{ key: string; cause?: unknown } | null>(null);
  const message = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';

  useEffect(() => {
    let cancelled = false;
    manualProofreading.claim().then(
      (task) => {
        if (cancelled) return;
        if (task) navigate(manualTaskPath(task.id), { replace: true });
        else setFailure({ key: 'manual.none' });
      },
      (err: unknown) => {
        if (!cancelled) setFailure({ cause: err, key: 'manual.claimFailed' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt, navigate]);

  return (
    <main className="manual-proofreading">
      <h1>{t('manual.one')}</h1>
      <p role="status">{message || t('manual.searching')}</p>
      <div className="manual-actions">
        {message && (
          <button
            className="btn btn-secondary"
            onClick={() => {
              setFailure(null);
              setAttempt((value) => value + 1);
            }}
          >
            {t('manual.retry')}
          </button>
        )}
        <Link to="/mine">{t('manual.mine')}</Link>
      </div>
    </main>
  );
}

const activityLabels: Record<ManualBoard['pages'][number]['activity'], string> = {
  free: 'manual.activity.free',
  taken: 'manual.activity.taken',
  editor: 'manual.activity.editor',
  question: 'manual.activity.question',
  checked: 'manual.activity.checked',
  previously_checked: 'manual.activity.previously_checked',
  unavailable: 'manual.activity.unavailable',
};

function ChapterBoard({ id, editor }: { id: number; editor: boolean }) {
  const { t } = useTranslation('proofreading');
  const [board, setBoard] = useState<ManualBoard>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ key: string; cause?: unknown } | null>(null);
  const notice = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const [revision, setRevision] = useState(0);
  const navigate = useNavigate();

  useEffect(() => {
    let cancelled = false;
    manualProofreading.board(id).then(
      (result) => {
        if (!cancelled) setBoard(result);
      },
      (error: unknown) => {
        if (!cancelled) setFailure({ cause: error, key: 'manual.boardFailed' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [id, revision]);

  async function claim() {
    setBusy(true);
    setFailure(null);
    try {
      const task = await manualProofreading.claim(id);
      if (task) navigate(manualTaskPath(task.id));
      else setFailure({ key: 'manual.noFreePages' });
    } catch (error) {
      setFailure({ cause: error, key: 'manual.claimFailed' });
    } finally {
      setBusy(false);
      setRevision((value) => value + 1);
    }
  }

  const own = board?.pages.find((page) => page.own);
  return (
    <main className="manual-proofreading">
      {board && (
        <Link to={chapterPath({ id: board.work_id }, { id })}>{t('manual.chapterLink')}</Link>
      )}
      <h1>{board ? t('manual.chapterTitle', { title: board.title }) : t('manual.chapter')}</h1>
      {notice && <p role="status">{notice}</p>}
      {!board && !notice && <p>{t('common:loading.route')}</p>}
      {board && (
        <>
          <div className="manual-actions">
            {own?.task_id ? (
              <Link className="btn btn-primary" to={manualTaskPath(own.task_id)}>
                {t('manual.resume')}
              </Link>
            ) : (
              <button className="btn btn-primary" disabled={busy} onClick={() => void claim()}>
                {t('manual.claim')}
              </button>
            )}
            <button
              className="btn btn-secondary"
              onClick={() => {
                setFailure(null);
                setRevision((value) => value + 1);
              }}
            >
              {t('manual.reloadBoard')}
            </button>
            <Link to="/mine">{t('manual.mine')}</Link>
          </div>
          {editor && <ManualStarterToggle target="chapter" id={id} />}
          <ul className="manual-list">
            {board.pages.map((page) => (
              <li key={page.page_id}>
                <Link to={pagePath({ id: board.work_id }, page.page_number)}>
                  {pageLabel(page.page_number, board.page_offset)}
                </Link>
                <span>{page.own ? t('manual.own') : t(activityLabels[page.activity])}</span>
                {page.pending > 0 && <span>{t('manual.pending', { count: page.pending })}</span>}
                {page.checked_version && (
                  <span>
                    {t('manual.checkedVersion', { version: page.checked_version })}
                    {page.stale &&
                      ` · ${t('manual.staleVersion', { version: page.current_version })}`}
                  </span>
                )}
                {page.task_id && (
                  <Link to={manualTaskPath(page.task_id)}>{t('manual.continue')}</Link>
                )}
                {page.question_id && (
                  <Link to={manualTaskPath(page.question_id)}>
                    {page.question_stale ? t('manual.staleLine') : t('manual.disputed')}
                  </Link>
                )}
                {page.result_id && page.result_id !== page.question_id && (
                  <Link to={manualTaskPath(page.result_id)}>{t('manual.result')}</Link>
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
  const { t } = useTranslation('proofreading');
  const [task, setTask] = useState<ManualTask>();
  const [failure, setFailure] = useState<{ key: string; cause?: unknown } | null>(null);
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let cancelled = false;
    manualProofreading.task(id).then(
      (result) => {
        if (!cancelled) setTask(result);
      },
      (err: unknown) => {
        if (!cancelled) setFailure({ cause: err, key: 'manual.taskFailed' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [id, revision]);

  const reload = () => {
    setFailure(null);
    setTask(undefined);
    setRevision((value) => value + 1);
  };

  if (!task)
    return <main className="manual-proofreading">{error || t('common:loading.route')}</main>;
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
  const { t } = useTranslation('proofreading');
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
      <h2>{t('manual.scan')}</h2>
      {task.scan_url ? (
        <ScanViewer src={task.scan_url} alt={pageLabel(task.page_number, task.page_offset)} />
      ) : (
        <p>{t('manual.noScan')}</p>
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
  const { t } = useTranslation('proofreading');
  const original = task.markdown ?? '';
  const key = `manual-proofreading:${task.id}:${task.current_sha256}`;
  const [draft, setDraft] = useState(() => readDraft(key, original));
  const [mode, setMode] = useState<'compare' | 'question'>('compare');
  const [selection, setSelection] = useState<{ start: number; end: number }>();
  const [reading, setReading] = useState('');
  const [question, setQuestion] = useState('');
  const [scan, setScan] = useState<LoadedScan>(task.scan_url ? 'loading' : 'failed');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ key: string; cause?: unknown } | null>(null);
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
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
      setFailure({ key: 'manual.cursor' });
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
    setFailure(null);
    setSelection({ start: sourceStart, end: offset });
    setReading(line);
  }

  async function submit(input: ManualSubmission) {
    setBusy(true);
    setFailure(null);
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
      setFailure({ cause: err, key: 'manual.retrySubmit' });
    } finally {
      setBusy(false);
    }
  }

  const ready = !busy && scan === 'ready';
  return (
    <>
      {task.chapter_id && (
        <Link to={manualChapterPath(task.chapter_id)}>{t('manual.backBoard')}</Link>
      )}
      <p>{t('manual.compareHelp')}</p>
      <p>{t('manual.textVersion', { version: task.current_version })}</p>
      <div className="manual-comparison">
        <section>
          {mode === 'compare' ? (
            <>
              <Suspense fallback={<p role="status">{t('manual.editorLoading')}</p>}>
                <ManualProofreadingEditor
                  value={draft.text}
                  disabled={busy}
                  onChange={(text) => setDraft((current) => ({ ...current, text }))}
                />
              </Suspense>
              <label>
                {t('manual.correctionNote')}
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
                {t('manual.pageText')}
                <textarea ref={textArea} rows={16} value={original} readOnly />
              </label>
              <p>{t('manual.markHelp')}</p>
              <button className="btn btn-secondary" disabled={!ready} onClick={markLine}>
                {t('manual.markLine')}
              </button>
              {selection && (
                <>
                  <label>
                    {t('manual.reading')}
                    <input
                      value={reading}
                      maxLength={1000}
                      onChange={(event) => setReading(event.target.value)}
                    />
                  </label>
                  <label>
                    {t('manual.lineQuestion')}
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
                    {t('manual.askReader')}
                  </button>
                </>
              )}
            </>
          )}
        </section>
        <ComparisonScan task={task} onState={setScan} />
      </div>
      {scan === 'failed' && <p role="status">{t('manual.scanFailed')}</p>}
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
              {t('manual.submitCorrection')}
            </button>
            <button
              className="btn btn-secondary"
              disabled={!ready || draft.text !== original}
              onClick={() => void submit({ action: 'clean' })}
            >
              {t('manual.noDifferences')}
            </button>
          </>
        ) : null}
        {task.chapter_id && (
          <button
            className="btn btn-secondary"
            disabled={busy}
            onClick={() => {
              setFailure(null);
              setMode(mode === 'compare' ? 'question' : 'compare');
            }}
          >
            {mode === 'compare' ? t('manual.hasQuestion') : t('manual.backToText')}
          </button>
        )}
        <button
          className="btn btn-secondary"
          disabled={busy}
          onClick={() => void submit({ action: task.chapter_id ? 'release' : 'skip' })}
        >
          {task.chapter_id ? t('manual.release') : t('manual.skip')}
        </button>
        {(scan === 'failed' || error) && (
          <button className="btn btn-secondary" disabled={busy} onClick={reload}>
            {t('manual.reloadTask')}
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
  const { t } = useTranslation('proofreading');
  const [reading, setReading] = useState('');
  const [scan, setScan] = useState<LoadedScan>(task.scan_url ? 'loading' : 'failed');
  const [failure, setFailure] = useState<{ key: string; cause?: unknown } | null>(null);
  const notice = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const linkField = useRef<HTMLInputElement>(null);

  async function act(change: () => Promise<ManualTask>) {
    setFailure(null);
    setBusy(true);
    try {
      onChange(await change());
    } catch (error) {
      setFailure({ cause: error, key: 'manual.saveAnswerFailed' });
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
          {t(isQuestion ? 'manual.questionVersion' : 'manual.proofreadVersion', {
            version: task.base_version,
          })}
        </p>
      )}
      {task.result_version && task.result_version !== task.base_version && (
        <p>{t('manual.checkedVersion', { version: task.result_version })}.</p>
      )}
      {task.stale && <p>{t('manual.staleVersion', { version: task.current_version })}.</p>}
      {isQuestion && task.line_private && <p>{t('manual.restrictedHistory')}</p>}
      {isQuestion && !task.line_private && (
        <div className="manual-comparison">
          <section aria-labelledby="manual-disputed-line">
            <h2 id="manual-disputed-line" tabIndex={-1}>
              {t('manual.disputed')}
            </h2>
            <pre className="manual-line">
              {task.line_before}
              <mark>{task.original}</mark>
              {task.line_after}
            </pre>
            <p>{task.question}</p>
            <dl className="manual-readings">
              <dt>{t('manual.firstReading')}</dt>
              <dd>
                <pre>{task.first_reading}</pre>
              </dd>
              {task.second_reading && (
                <>
                  <dt>{t('manual.secondReading')}</dt>
                  <dd>
                    <pre>{task.second_reading}</pre>
                  </dd>
                </>
              )}
              {task.selected && (
                <>
                  <dt>{t('manual.editorChose')}</dt>
                  <dd>
                    <pre>{task.selected === 1 ? task.first_reading : task.second_reading}</pre>
                  </dd>
                </>
              )}
            </dl>
            {task.historical && (
              <p>{t('manual.decisionVersion', { version: task.base_version })}</p>
            )}
            {canAnswer && (
              <>
                <label>
                  {t('manual.reading')}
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
                  {t('manual.submitReading')}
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
                    {t(
                      task.stale
                        ? choice === 1
                          ? 'manual.chooseFirstHistorical'
                          : 'manual.chooseSecondHistorical'
                        : choice === 1
                          ? 'manual.chooseFirst'
                          : 'manual.chooseSecond',
                    )}
                  </button>
                ))}
              </div>
            )}
            {notice && <p role="alert">{notice}</p>}
            {!task.selected && (
              <button className="btn btn-secondary" disabled={busy} onClick={reload}>
                {t('manual.reloadLine')}
              </button>
            )}
          </section>
          <ComparisonScan task={task} onState={setScan} />
        </div>
      )}
      <div className="manual-actions">
        <Link className="btn btn-secondary" to="/mine">
          {t('manual.mine')}
        </Link>
        {task.chapter_id ? (
          <Link className="btn btn-secondary" to={manualChapterPath(task.chapter_id)}>
            {t('manual.backBoard')}
          </Link>
        ) : (
          <Link className="btn btn-secondary" to="/proofread/one">
            {t('manual.more')}
          </Link>
        )}
        {editor && isQuestion && <Link to="/suggestions/queue">{t('manual.queue')}</Link>}
      </div>
      {share && (
        <div className="manual-share">
          <label htmlFor="manual-share-link">
            {isQuestion ? t('manual.questionLink') : t('manual.resultLink')}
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
            {copied ? t('manual.copied') : t('manual.copy')}
          </button>
        </div>
      )}
    </>
  );
}
