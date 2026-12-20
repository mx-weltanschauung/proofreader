import { Trans, useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { isAxiosError } from 'axios';
import {
  API_BASE_URL,
  proofreadAPI,
  type ProofreadDecision,
  type ProofreadFinding,
  type ProofreadPage,
  type ProofreadRun,
} from '../services/api';
import { MarkdownDiff } from '../components/MarkdownDiff';
import { ProofreadScan } from '../components/ProofreadScan';
import { useAuth } from '../hooks/useAuth';
import { readerImpersonation } from '../services/session';
import { joinPathFor } from '../utils/returnUrl';
import { chapterPath, pagePath } from '../utils/paths';
import './ProofreadChapter.css';

function proposal(page: ProofreadPage) {
  const runes = Array.from(page.base_markdown);
  const accepted = (page.findings ?? [])
    .filter((f) => f.decision === 'accepted')
    .sort((a, b) => a.start_rune - b.start_rune || a.end_rune - b.end_rune);
  let end = 0,
    previousStart = -1,
    previousEnd = -1;
  const chunks: string[] = [];
  for (const f of accepted) {
    if (f.start_rune < end || (previousStart === f.start_rune && previousEnd === f.end_rune))
      return null;
    chunks.push(runes.slice(end, f.start_rune).join(''), f.replacement);
    end = f.end_rune;
    previousStart = f.start_rune;
    previousEnd = end;
  }
  return chunks.join('') + runes.slice(end).join('');
}
function hasChangedProposal(page: ProofreadPage) {
  const text = proposal(page);
  return text !== null && text !== page.base_markdown;
}
const outcomes: Record<string, string> = {
  submitted: 'review.outcome.submitted',
  already_submitted: 'review.outcome.already_submitted',
  rate_limited: 'review.outcome.rate_limited',
  refresh_required: 'review.outcome.refresh_required',
  stale: 'review.outcome.stale',
  failed: 'review.outcome.failed',
};

const skipLabels: Record<string, string> = {
  page_unavailable: 'review.skip.page',
  blank_page: 'review.skip.blank',
  scan_unavailable: 'review.skip.scan',
};

function skipLabel(page: ProofreadPage, t: TFunction, locale: string) {
  const key = page.skip_reason_code && skipLabels[page.skip_reason_code];
  return key
    ? t(key)
    : locale === 'ru' && page.skip_reason
      ? page.skip_reason
      : t('review.skip.page');
}

function pageStatus(p: ProofreadPage, t: TFunction, locale: string, result?: string) {
  if (p.skip_reason) return skipLabel(p, t, locale);
  if (p.submitted_at) return t(outcomes.submitted);
  if (p.stale) return t(outcomes.stale);
  if (result && outcomes[result]) return t(outcomes[result]);
  if (p.analysis_status === 'failed') return t('review.analysisFailed');
  if (p.analysis_status === 'pending') return t('review.pendingAnalysis');
  if (!p.findings?.length) return t('review.noFindings');
  const pending = p.findings.filter((f) => f.decision === 'pending').length;
  return pending ? t('review.pendingFindings', { count: pending }) : t('review.findingsResolved');
}

function Review({ id }: { id: number }) {
  const { t, i18n } = useTranslation('chapterProofreading');
  const navigate = useNavigate();
  const [run, setRun] = useState<ProofreadRun | null>(null);
  const [pageID, select] = useState<number>();
  const [active, setActive] = useState<number>();
  const [editing, setEditing] = useState<number>();
  const [draft, setDraft] = useState('');
  const acting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState('');
  const error = errorKey ? t(errorKey) : '';
  const [code, setCode] = useState('');
  const [results, setResults] = useState<Record<number, string>>({});
  const mark = useRef<HTMLElement>(null);
  const [scanAttempt, setScanAttempt] = useState(0);
  const reload = useCallback(async () => {
    try {
      const fresh = await proofreadAPI.get(id);
      setRun(fresh);
    } catch (e) {
      if (isAxiosError(e) && [403, 404].includes(e.response?.status ?? 0)) setRun(null);
      throw e;
    }
  }, [id]);
  useEffect(() => {
    let live = true;
    proofreadAPI
      .get(id)
      .then((fresh) => {
        if (live) setRun(fresh);
      })
      .catch(() => {
        if (live) setErrorKey('review.runFailed');
      });
    return () => {
      live = false;
    };
  }, [id]);
  const page = run?.pages.find((p) => p.page_id === pageID) ?? run?.pages[0];
  const findings = page?.findings ?? [];
  const selected = findings.find((f) => f.id === active);
  useEffect(() => {
    mark.current?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);
  async function act(fn: () => Promise<void>) {
    if (acting.current) return;
    acting.current = true;
    setBusy(true);
    setErrorKey('');
    try {
      await fn();
    } catch (e) {
      setErrorKey(
        isAxiosError(e) && e.response?.status === 429
          ? 'review.outcome.rate_limited'
          : 'review.actionFailed',
      );
    } finally {
      acting.current = false;
      setBusy(false);
    }
  }
  async function submitReady() {
    try {
      const pages = ready.map((p) => ({
        page_id: p.page_id,
        accepted: Object.fromEntries(
          (p.findings ?? [])
            .filter((f) => f.decision === 'accepted')
            .map((f) => [f.id, f.replacement]),
        ),
      }));
      const response = await proofreadAPI.submit(id, pages);
      setResults(Object.fromEntries(response.pages.map((p) => [p.page_id, p.status])));
    } catch (e) {
      if (!isAxiosError(e) || e.response) throw e;
      await reload();
      setErrorKey('review.unknownSubmit');
      return;
    }
    await reload();
  }
  async function decide(f: ProofreadFinding, decision: ProofreadDecision, replacement: string) {
    await act(async () => {
      await proofreadAPI.decide(id, f.id, decision, replacement);
      setRun(
        (prev) =>
          prev && {
            ...prev,
            pages: prev.pages.map((p) =>
              p.page_id !== page?.page_id
                ? p
                : {
                    ...p,
                    findings:
                      p.findings?.map((item) =>
                        item.id === f.id ? { ...item, decision, replacement } : item,
                      ) ?? null,
                  },
            ),
          },
      );
      setEditing(undefined);
    });
  }
  const ready = (run?.pages ?? []).filter(
    (p) =>
      !p.skip_reason &&
      !p.submitted_at &&
      !p.stale &&
      !['submitted', 'already_submitted', 'stale'].includes(results[p.page_id]) &&
      p.analysis_status === 'analyzed' &&
      p.findings?.some((f) => f.decision === 'accepted') &&
      p.findings.every((f) => f.decision !== 'pending') &&
      hasChangedProposal(p),
  );
  const original = Array.from(page?.base_markdown ?? '');
  const proposed = page && proposal(page);
  const locked =
    !!page?.submitted_at ||
    !!page?.stale ||
    ['stale', 'submitted', 'already_submitted'].includes(results[page?.page_id ?? 0]);
  return (
    <main className="proof-review">
      <h1>{t('review.heading')}</h1>
      {run && (
        <>
          <Link to={chapterPath({ id: run.work_id }, { id: run.chapter_id })}>
            {t('review.back')}
          </Link>
          <button
            disabled={busy || editing !== undefined}
            onClick={() =>
              act(async () => {
                const fresh = await proofreadAPI.create(run.work_id, run.chapter_id);
                navigate(`/proofread/runs/${fresh.id}`);
              })
            }
          >
            {t('review.new')}
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button
        disabled={busy || (!run && !error) || editing !== undefined}
        onClick={() => act(reload)}
      >
        {t('review.reload')}
      </button>
      {run && (
        <>
          <details className="proof-helper">
            <summary>
              <span className="proof-helper-summary-title">{t('review.helper.connect')}</span>
              <span className="proof-helper-summary-note">{t('review.helper.caption')}</span>
            </summary>
            <div className="proof-helper-content">
              <p className="proof-helper-intro">{t('review.helper.intro')}</p>
              <ol className="proof-helper-steps">
                <li className="proof-helper-step">
                  <span className="proof-helper-step-number" aria-hidden="true">
                    1
                  </span>
                  <div className="proof-helper-step-content">
                    <h3>{t('review.helper.pairHeading')}</h3>
                    <p>
                      <Trans
                        t={t}
                        i18nKey="review.helper.install"
                        components={{ help: <Link to="/help#proofread-assist" /> }}
                      />
                    </p>
                    <button
                      className="proof-helper-pair-button"
                      disabled={busy || readerImpersonation !== null}
                      onClick={() => act(async () => setCode((await proofreadAPI.pair(id)).code))}
                    >
                      {readerImpersonation ? t('review.helper.ownerOnly') : t('review.helper.pair')}
                    </button>
                    {code && (
                      <pre className="proof-helper-command">
                        <code>
                          proofread-assist pair {code} --site-url{' '}
                          {API_BASE_URL || window.location.origin}
                        </code>
                      </pre>
                    )}
                  </div>
                </li>
                <li className="proof-helper-step">
                  <span className="proof-helper-step-number" aria-hidden="true">
                    2
                  </span>
                  <div className="proof-helper-step-content">
                    <h3>{t('review.helper.methods')}</h3>
                    <p>{t('review.helper.methodsBody')}</p>
                    <div className="proof-helper-methods">
                      <article className="proof-helper-method proof-helper-method--claude">
                        <h4>Claude Code</h4>
                        <p>
                          <Trans
                            t={t}
                            i18nKey="review.helper.claude"
                            components={{ flag: <code /> }}
                          />
                        </p>
                        <pre className="proof-helper-command">
                          <code>proofread-assist run {id} --claude --vision</code>
                        </pre>
                      </article>
                      <article className="proof-helper-method">
                        <h4>Anthropic API</h4>
                        <p>
                          <Trans
                            t={t}
                            i18nKey="review.helper.anthropic"
                            components={{ key: <code /> }}
                          />
                        </p>
                        <pre className="proof-helper-command">
                          <code>
                            proofread-assist run {id} --claude-api --model{' '}
                            {t('review.helper.modelPlaceholder')} --vision
                          </code>
                        </pre>
                      </article>
                      <article className="proof-helper-method">
                        <h4>Codex CLI</h4>
                        <p>{t('review.helper.codex')}</p>
                        <pre className="proof-helper-command">
                          <code>proofread-assist run {id} --codex --vision</code>
                        </pre>
                      </article>
                      <article className="proof-helper-method">
                        <h4>{t('review.helper.openai')}</h4>
                        <p>
                          <Trans
                            t={t}
                            i18nKey="review.helper.openaiBody"
                            components={{ key: <code /> }}
                          />
                        </p>
                        <pre className="proof-helper-command">
                          <code>proofread-assist configure {id} --model-url URL --model MODEL</code>
                        </pre>
                        <pre className="proof-helper-command">
                          <code>proofread-assist run {id}</code>
                        </pre>
                      </article>
                      <article className="proof-helper-method proof-helper-method--local">
                        <h4>{t('review.helper.local')}</h4>
                        <p>{t('review.helper.localBody')}</p>
                        <pre className="proof-helper-command">
                          <code>
                            proofread-assist run {id} --profile local-vision --model-url URL --model{' '}
                            {t('review.helper.modelPlaceholder')}
                          </code>
                        </pre>
                      </article>
                    </div>
                    <p className="proof-helper-batch-note">
                      <Trans
                        t={t}
                        i18nKey="review.helper.batch"
                        components={{ profile: <code />, flag: <code /> }}
                      />
                    </p>
                  </div>
                </li>
                <li className="proof-helper-step">
                  <span className="proof-helper-step-number" aria-hidden="true">
                    3
                  </span>
                  <div className="proof-helper-step-content">
                    <h3>{t('review.helper.review')}</h3>
                    <p>
                      <Trans
                        t={t}
                        i18nKey="review.helper.reviewBody"
                        components={{
                          command: <code />,
                          help: <Link to="/help#proofread-assist" />,
                        }}
                      />
                    </p>
                  </div>
                </li>
              </ol>
            </div>
          </details>
          <p>
            {t('review.progress', {
              checked: run.pages.filter(
                (entry) => entry.analysis_status === 'analyzed' && !entry.skip_reason,
              ).length,
              total: run.pages.length,
            })}
          </p>
          <div className="proof-layout">
            <nav aria-label={t('review.pagesLabel')}>
              <h2>{t('review.pages')}</h2>
              {run.pages.map((p) => (
                <button
                  key={p.page_id}
                  disabled={busy || editing !== undefined}
                  aria-current={p === page ? 'page' : undefined}
                  onClick={() => {
                    select(p.page_id);
                    setActive(undefined);
                  }}
                >
                  <strong>{t('review.page', { number: p.page_number })}</strong>
                  <span>{pageStatus(p, t, i18n.language, results[p.page_id])}</span>
                  <small>{t('review.findingsCount', { count: p.findings?.length ?? 0 })}</small>
                </button>
              ))}
            </nav>
            {page &&
              (page.skip_reason ? (
                <p role="status">
                  {t('review.skipped', { reason: skipLabel(page, t, i18n.language) })}
                </p>
              ) : (
                <>
                  {page.scan_url && (
                    <ProofreadScan
                      key={page.page_id}
                      attempt={scanAttempt}
                      number={page.page_number}
                      url={page.scan_url}
                      box={selected?.scan_bbox}
                      refreshDisabled={busy || editing !== undefined}
                      refresh={() =>
                        act(async () => {
                          await reload();
                          setScanAttempt((n) => n + 1);
                        })
                      }
                    />
                  )}
                  <section className="proof-text">
                    <h2>{t('review.pageText', { number: page.page_number })}</h2>
                    <p>{pageStatus(page, t, i18n.language, results[page.page_id])}</p>
                    {page.analysis_error && <p>{page.analysis_error}</p>}
                    {!page.submitted_at && (page.stale || results[page.page_id] === 'stale') && (
                      <>
                        <Link to={pagePath({ id: run.work_id }, page.page_number)}>
                          {t('review.openCurrent')}
                        </Link>
                        <p>{t('review.refreshWarning')}</p>
                        <button
                          disabled={busy}
                          onClick={() =>
                            act(async () => {
                              await proofreadAPI.refreshPage(id, page.page_id);
                              setResults((prev) => ({ ...prev, [page.page_id]: '' }));
                              setActive(undefined);
                              setEditing(undefined);
                              await reload();
                            })
                          }
                        >
                          {t('review.refreshPage')}
                        </button>
                      </>
                    )}
                    <h3>{t('review.original')}</h3>
                    <pre>
                      {selected ? (
                        <>
                          {original.slice(0, selected.start_rune).join('')}
                          <mark ref={mark}>{selected.old || '▏'}</mark>
                          {original.slice(selected.end_rune).join('')}
                        </>
                      ) : (
                        page.base_markdown
                      )}
                    </pre>
                    <h3>{t('review.proposed')}</h3>
                    {proposed === null ? (
                      <p role="alert">{t('review.overlap')}</p>
                    ) : (
                      <>
                        <pre aria-label={t('review.proposed')}>{proposed}</pre>
                        {proposed === page.base_markdown &&
                          findings.some((f) => f.decision === 'accepted') && (
                            <p>{t('review.unchanged')}</p>
                          )}
                        {proposed !== page.base_markdown && (
                          <MarkdownDiff before={page.base_markdown} after={proposed ?? ''} />
                        )}
                      </>
                    )}
                    <h3>{t('review.findings')}</h3>
                    {findings.map((f) => (
                      <article key={f.id}>
                        <button aria-pressed={active === f.id} onClick={() => setActive(f.id)}>
                          {f.old || t('review.insert')} → {f.new || t('review.remove')}
                        </button>
                        <p>{f.reason}</p>
                        <small>
                          {f.source} · {f.scan_bbox ? t('review.located') : t('review.notLocated')}{' '}
                          · {t(`review.decision.${f.decision}`)}
                        </small>
                        {editing === f.id ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void decide(f, 'accepted', draft);
                            }}
                          >
                            <label>
                              {t('review.replacement')}
                              <textarea value={draft} onChange={(e) => setDraft(e.target.value)} />
                            </label>
                            <button disabled={busy}>{t('review.saveAccept')}</button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setEditing(undefined)}
                            >
                              {t('review.cancel')}
                            </button>
                          </form>
                        ) : (
                          <fieldset disabled={busy || locked || editing !== undefined}>
                            <button
                              onClick={() =>
                                decide(
                                  f,
                                  'accepted',
                                  f.decision === 'accepted' ? f.replacement : f.new,
                                )
                              }
                            >
                              {t('review.accept')}
                            </button>
                            <button onClick={() => decide(f, 'rejected', f.new)}>
                              {t('review.reject')}
                            </button>
                            <button
                              onClick={() => {
                                setActive(f.id);
                                setEditing(f.id);
                                setDraft(f.decision === 'accepted' ? f.replacement : f.new);
                              }}
                            >
                              {t('review.edit')}
                            </button>
                          </fieldset>
                        )}
                      </article>
                    ))}
                  </section>
                </>
              ))}
          </div>
          <section className="proof-batch">
            <h2>{t('review.submitHeading')}</h2>
            <p>{t('review.ready', { count: ready.length })}</p>
            {ready.map((p) => (
              <details open key={p.page_id}>
                <summary>{t('review.final', { number: p.page_number })}</summary>
                <pre>{proposal(p)}</pre>
                <MarkdownDiff before={p.base_markdown} after={proposal(p) ?? ''} />
              </details>
            ))}
            <button
              className="btn btn-primary"
              disabled={!ready.length || busy || editing !== undefined}
              onClick={() => act(submitReady)}
            >
              {t('review.submit')}
            </button>
          </section>
        </>
      )}
    </main>
  );
}
export default function ProofreadChapter() {
  const { t } = useTranslation('chapterProofreading');
  const { runId } = useParams();
  const user = useAuth((s) => s.user);
  const location = useLocation();
  if (!user) return <Navigate replace to={joinPathFor(location.pathname, location.search)} />;
  if (user.role !== 'reader') return <p>{t('review.readerOnly')}</p>;
  return <Review key={user.id + '-' + runId} id={Number(runId)} />;
}
