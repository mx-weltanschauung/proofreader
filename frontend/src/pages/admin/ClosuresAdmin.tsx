import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  chaptersApi,
  closuresApi,
  editionsApi,
  journalsApi,
  pagesApi,
  worksApi,
} from '../../services/api';
import type { ActiveClosure, ClosureEntry } from '../../types';
import { apiErrorMessage } from '../../utils/apiError';
import { chapterPath, editionPath, journalPath, pagePath, workPath } from '../../utils/paths';
import './ClosuresAdmin.css';

const PAGE = 100;

function entityHref(row: ClosureEntry | ActiveClosure): string | null {
  if ('page_number' in row && row.kind === 'page' && row.work_id && row.page_number) {
    return pagePath({ id: row.work_id }, row.page_number);
  }
  if (row.kind === 'work') return workPath({ id: row.entity_id });
  if (row.kind === 'edition') return editionPath({ id: row.entity_id });
  if ('slug' in row && row.kind === 'journal' && row.slug) return journalPath({ slug: row.slug });
  if ('work_id' in row && row.kind === 'chapter' && row.work_id) {
    return chapterPath({ id: row.work_id }, { id: row.entity_id });
  }
  return null;
}

function rowKey(row: ActiveClosure): string {
  return `${row.kind}-${row.entity_id}-${row.scope}`;
}

function displayDate(at: string | null, format: Intl.DateTimeFormat): string {
  if (!at) return '—';
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? '—' : format.format(date);
}

async function openClosure(row: ActiveClosure, reason: string): Promise<void> {
  if (row.kind === 'page' && row.work_id !== null) {
    await pagesApi.setClosed(row.work_id, row.entity_id, false, reason);
    return;
  }
  if (row.kind === 'chapter') {
    if (row.work_id === null) throw new Error('Missing volume for chapter');
    await chaptersApi.setClosed(row.work_id, row.entity_id, false, reason);
    return;
  }
  if (row.kind === 'work' && row.scope === 'scans') {
    await worksApi.setScansHidden(row.entity_id, false, reason);
    return;
  }
  const api = row.kind === 'work' ? worksApi : row.kind === 'edition' ? editionsApi : journalsApi;
  await api.setClosed(row.entity_id, false, reason);
}

export const ClosuresAdmin: React.FC = () => {
  const { t, i18n } = useTranslation('admin');
  const date = new Intl.DateTimeFormat(i18n.language, {
    timeZone: 'Europe/Moscow',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const [tab, setTab] = useState<'active' | 'journal'>('active');
  const [activeRows, setActiveRows] = useState<ActiveClosure[]>([]);
  const [journalRows, setJournalRows] = useState<ClosureEntry[]>([]);
  const [activeLoading, setActiveLoading] = useState(true);
  const [journalLoading, setJournalLoading] = useState(false);
  const [activeMore, setActiveMore] = useState(false);
  const [journalMore, setJournalMore] = useState(false);
  const [activeAppending, setActiveAppending] = useState(false);
  const [journalAppending, setJournalAppending] = useState(false);
  const [activeFailure, setActiveFailure] = useState<{ cause: unknown } | null>(null);
  const activeError = activeFailure
    ? apiErrorMessage(activeFailure.cause, t('closures.activeFailed'))
    : '';
  const [journalFailure, setJournalFailure] = useState<{ cause: unknown } | null>(null);
  const journalError = journalFailure
    ? apiErrorMessage(journalFailure.cause, t('closures.journalFailed'))
    : '';
  const [opening, setOpening] = useState<Set<string>>(() => new Set());
  const [openErrors, setOpenErrors] = useState<Record<string, { cause: unknown } | undefined>>({});
  const activeRequest = useRef(0);
  const journalRequest = useRef(0);
  const tabRef = useRef<'active' | 'journal'>('active');
  const openingRef = useRef(new Set<string>());

  const loadActive = useCallback(async (offset: number) => {
    const request = ++activeRequest.current;
    try {
      const { data } = await closuresApi.active({ limit: PAGE, offset });
      if (request !== activeRequest.current) return;
      setActiveRows((prev) => (offset === 0 ? data : [...prev, ...data]));
      setActiveMore(data.length === PAGE);
      setActiveFailure(null);
    } catch (err: unknown) {
      if (request !== activeRequest.current) return;
      setActiveFailure({ cause: err });
    } finally {
      if (request === activeRequest.current) {
        setActiveLoading(false);
        setActiveAppending(false);
      }
    }
  }, []);

  const loadJournal = useCallback(async (offset: number) => {
    const request = ++journalRequest.current;
    try {
      const { data } = await closuresApi.list({ limit: PAGE, offset });
      if (request !== journalRequest.current) return;
      setJournalRows((prev) => (offset === 0 ? data : [...prev, ...data]));
      setJournalMore(data.length === PAGE);
      setJournalFailure(null);
    } catch (err: unknown) {
      if (request !== journalRequest.current) return;
      setJournalFailure({ cause: err });
    } finally {
      if (request === journalRequest.current) {
        setJournalLoading(false);
        setJournalAppending(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadActive(0);
  }, [loadActive]);

  const selectTab = (next: 'active' | 'journal') => {
    if (tab === next) return;
    tabRef.current = next;
    setTab(next);
    if (next === 'journal') {
      setJournalLoading(true);
      void loadJournal(0);
    } else {
      setActiveLoading(true);
      void loadActive(0);
    }
  };

  const open = async (row: ActiveClosure) => {
    const reason = window.prompt(t('closures.reasonPrompt'))?.trim();
    if (!reason) return;
    const key = rowKey(row);
    if (openingRef.current.has(key)) return;
    openingRef.current.add(key);
    setOpening(new Set(openingRef.current));
    setOpenErrors((prev) => ({ ...prev, [key]: undefined }));
    try {
      await openClosure(row, reason);
      setActiveLoading(tabRef.current === 'active');
      await loadActive(0);
      if (tabRef.current === 'journal') {
        setJournalLoading(true);
        await loadJournal(0);
      }
    } catch (err: unknown) {
      setOpenErrors((prev) => ({ ...prev, [key]: { cause: err } }));
    } finally {
      openingRef.current.delete(key);
      setOpening(new Set(openingRef.current));
    }
  };

  const isLoading = tab === 'active' ? activeLoading : journalLoading;
  const error = tab === 'active' ? activeError : journalError;

  return (
    <div className="closures-admin">
      <h1>{t('closures.heading')}</h1>
      <p className="closures-admin-note">{t('closures.intro')}</p>
      <div className="closures-admin-tabs" role="tablist" aria-label={t('closures.heading')}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'active'}
          onClick={() => selectTab('active')}
        >
          {t('closures.active')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'journal'}
          onClick={() => selectTab('journal')}
        >
          {t('closures.journal')}
        </button>
      </div>
      <div
        role="tabpanel"
        aria-label={tab === 'active' ? t('closures.active') : t('closures.journal')}
      >
        {isLoading ? (
          <div className="loading-state">{t('common:loading.route')}</div>
        ) : error ? (
          <div className="error-state">{error}</div>
        ) : tab === 'active' ? (
          <>
            <p className="closures-admin-note">{t('closures.openNote')}</p>
            {activeRows.length === 0 ? (
              <p>{t('closures.noActive')}</p>
            ) : (
              <div className="closures-admin-table-scroll">
                <table className="closures-admin-table">
                  <thead>
                    <tr>
                      <th>{t('closures.target')}</th>
                      <th>{t('closures.scope')}</th>
                      <th>{t('closures.since')}</th>
                      <th>{t('closures.reason')}</th>
                      <th>{t('closures.who')}</th>
                      <th>{t('closures.action')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeRows.map((row) => {
                      const href = entityHref(row);
                      const key = rowKey(row);
                      return (
                        <tr key={key}>
                          <td>
                            <span className="closures-admin-kind">
                              {t(`closures.kind.${row.kind}`)}
                            </span>{' '}
                            {href ? <Link to={href}>{row.title}</Link> : row.title}
                            {row.inherited && (
                              <div className="closures-admin-inherited">
                                {t('closures.inherited')}
                              </div>
                            )}
                          </td>
                          <td>{row.scope === 'scans' ? t('closures.scans') : t('closures.all')}</td>
                          <td>{displayDate(row.at, date)}</td>
                          <td>{row.reason || '—'}</td>
                          <td>{row.actor_name || '—'}</td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={opening.has(key)}
                              onClick={() => void open(row)}
                            >
                              {t('closures.open')}
                            </button>
                            {openErrors[key] && (
                              <div className="closures-admin-row-error" role="alert">
                                {apiErrorMessage(openErrors[key]?.cause, t('closures.openFailed'))}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {activeMore && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={activeAppending}
                onClick={() => {
                  setActiveAppending(true);
                  void loadActive(activeRows.length);
                }}
              >
                {t('closures.more')}
              </button>
            )}
          </>
        ) : (
          <>
            {journalRows.length === 0 ? (
              <p>{t('closures.noHistory')}</p>
            ) : (
              <div className="closures-admin-table-scroll">
                <table className="closures-admin-table">
                  <thead>
                    <tr>
                      <th>{t('closures.when')}</th>
                      <th>{t('closures.target')}</th>
                      <th>{t('closures.scope')}</th>
                      <th>{t('closures.action')}</th>
                      <th>{t('closures.reason')}</th>
                      <th>{t('closures.who')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {journalRows.map((row) => {
                      const href = entityHref(row);
                      return (
                        <tr key={`${row.kind}-${row.entity_id}-${row.scope}-${row.at}`}>
                          <td>{displayDate(row.at, date)}</td>
                          <td>
                            <span className="closures-admin-kind">
                              {t(`closures.kind.${row.kind}`)}
                            </span>{' '}
                            {href ? <Link to={href}>{row.title}</Link> : row.title}
                          </td>
                          <td>{row.scope === 'scans' ? t('closures.scans') : t('closures.all')}</td>
                          <td>
                            {row.scope === 'scans'
                              ? row.closed
                                ? t('closures.scansHidden')
                                : t('closures.scansShown')
                              : row.closed
                                ? t('closures.closed')
                                : t('closures.opened')}
                          </td>
                          <td>{row.reason}</td>
                          <td>{row.actor_name}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {journalMore && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={journalAppending}
                onClick={() => {
                  setJournalAppending(true);
                  void loadJournal(journalRows.length);
                }}
              >
                {t('closures.more')}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
};
