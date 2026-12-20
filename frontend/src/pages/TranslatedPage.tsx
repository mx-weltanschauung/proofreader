import { corpusLanguageTag } from '../utils/corpusLanguage';
import { useTranslation } from 'react-i18next';
import { lazy, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { MarkdownDiff } from '../components/MarkdownDiff';
import { ReadingSurface } from '../components/ReadingSurface';
import { pagesApi } from '../services/api';
import {
  translationsApi,
  type TranslationDetail,
  type TranslationPage,
  type TranslationVersion,
} from '../services/translations';
import type { Page, Work } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import { printedFolio } from '../utils/folio';
import { pageAnchorId } from '../utils/pageAnchor';
import { chapterPath, pagePath } from '../utils/paths';
import { formatLongDate } from '../utils/russianDate';
import { translatedPagePath, translationPath } from '../utils/translationPaths';
import './ChapterView.css';

const MarkdownEditor = lazy(() =>
  import('../components/MarkdownEditor').then((mod) => ({ default: mod.MarkdownEditor })),
);

function pageHref(number: number) {
  return `#${pageAnchorId(number)}`;
}

type Props = {
  work: Work;
  translation: TranslationDetail;
  number: number;
  chapter?: number;
  credits: string;
  editable: boolean;
  onSaved: () => void;
};

export function TranslatedPage({
  work,
  translation,
  number,
  chapter,
  credits,
  editable,
  onSaved,
}: Props) {
  const { t } = useTranslation('translations');
  const [record, setRecord] = useState<TranslationPage>();
  const [scan, setScan] = useState<Page>();
  const [failure, setFailure] = useState<{ key: string; cause?: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const [revision, setRevision] = useState(0);
  const html = record?.html ?? '';
  const readingPages = useMemo(
    () => (html ? [{ page_number: number, blank: false, html }] : []),
    [html, number],
  );

  useEffect(() => {
    const controller = new AbortController();
    translationsApi
      .page(work.id, translation.id, number, controller.signal)
      .then(({ data }) => {
        if (!controller.signal.aborted) {
          setRecord(data);
          setFailure(undefined);
        }
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setFailure({ cause: e, key: 'pageFailed' });
      });
    return () => controller.abort();
  }, [work.id, translation.id, number, revision]);

  useEffect(() => {
    if (!editable) return;
    let active = true;
    pagesApi
      .getByNumber(work.id, number)
      .then(({ data }) => {
        if (active) setScan(data);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [work.id, number, editable]);

  const selectedChapter = translation.chapters?.find((c) => c.id === chapter);
  const pages =
    translation.pages?.filter(
      ({ number }) =>
        !selectedChapter || (number >= selectedChapter.from && number <= selectedChapter.to),
    ) ?? [];
  const previous = [...pages].reverse().find((page) => page.number < number);
  const next = pages.find((page) => page.number > number);
  const folio = printedFolio(number, work) ?? number;
  const refresh = () => {
    setRevision((value) => value + 1);
    onSaved();
  };

  if (error) {
    return (
      <div role="alert" className="error-state">
        {error}
        {' · '}
        <Link to={translationPath(work, translation.id)}>{t('translationContents')}</Link>
      </div>
    );
  }
  if (!record) return <div className="loading-state">{t('loading')}</div>;

  const nav = (previous || next) && (
    <nav className="chapter-nav" aria-label={t('translationPages')}>
      {previous && (
        <Link
          className="chapter-nav-prev"
          to={translatedPagePath(work, translation.id, previous.number, chapter)}
        >
          {t('previousFolio', { page: printedFolio(previous.number, work) ?? previous.number })}
        </Link>
      )}
      {next && (
        <Link
          className="chapter-nav-next"
          to={translatedPagePath(work, translation.id, next.number, chapter)}
        >
          {t('nextFolio', { page: printedFolio(next.number, work) ?? next.number })}
        </Link>
      )}
    </nav>
  );

  return (
    <ReadingSurface
      work={work}
      language={translation.language}
      sourceAnnotations={false}
      pages={readingPages}
      footnotesHtml={record.footnotes_html ?? ''}
      pageHref={pageHref}
      printedPageNumbers
      initialVisiblePage={html ? number : undefined}
      emptyState={<p>{t('pageEmpty')}</p>}
      nav={nav}
      crumbs={() => (
        <Link to={translationPath(work, translation.id)} className="back-link">
          {t('backToContents')}
        </Link>
      )}
      header={
        <header className="chapter-header">
          <h1
            lang={
              selectedChapter?.original_title && !selectedChapter.title
                ? corpusLanguageTag(work.language)
                : corpusLanguageTag(translation.language, '')
            }
          >
            {selectedChapter?.title || selectedChapter?.original_title || translation.title}
          </h1>
          {selectedChapter && <p className="chapter-credits">{translation.title}</p>}
          <div className="chapter-meta">
            <span>{t('capitalFolio', { page: folio })}</span>
            <span>{credits}</span>
          </div>
          <div className="chapter-header-actions">
            <Link to={pagePath(work, number)}>{t('originalFolio', { page: folio })}</Link>
            {selectedChapter && (
              <Link to={chapterPath(work, { id: selectedChapter.id })}>{t('originalChapter')}</Link>
            )}
          </div>
          {record.stale && <p role="status">{t('sourceChanged')}</p>}
        </header>
      }
      footer={
        editable &&
        record.source_key && (
          <PageTranslationEditor
            key={`${record.page?.revision ?? 0}/${record.source_key}`}
            work={work}
            translation={translation}
            number={number}
            record={record}
            scan={scan}
            onSaved={refresh}
          />
        )
      }
    />
  );
}

function PageTranslationEditor({
  work,
  translation,
  number,
  record,
  scan,
  onSaved,
}: {
  work: Work;
  translation: TranslationDetail;
  number: number;
  record: TranslationPage;
  scan?: Page;
  onSaved: () => void;
}) {
  const { t, i18n } = useTranslation('translations');
  const [initial, setInitial] = useState(record.page?.content_markdown ?? '');
  const [text, setText] = useState(initial);
  const [reviewed, setReviewed] = useState(record.page?.reviewed ?? false);
  const [rechecked, setRechecked] = useState(false);
  const [open, setOpen] = useState(false);
  const [versions, setVersions] = useState<TranslationVersion[]>();
  const [failure, setFailure] = useState<{ key: string; cause?: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const [busy, setBusy] = useState(false);
  const sourceHeading = record.stale ? t('sourceDiff') : t('sourceMarkdown');

  async function save(event?: FormEvent) {
    event?.preventDefault();
    if (busy) return;
    setFailure(undefined);
    setBusy(true);
    try {
      await translationsApi.save(work.id, translation.id, number, {
        revision: record.page?.revision ?? 0,
        content_markdown: text,
        reviewed,
        rechecked,
        source_key: record.source_key!,
      });
      onSaved();
    } catch (e) {
      setFailure({ cause: e, key: 'saveTranslationFailed' });
    } finally {
      setBusy(false);
    }
  }

  async function loadVersions() {
    try {
      const { data } = await translationsApi.versions(work.id, translation.id, number);
      setVersions(data);
    } catch (e) {
      setFailure({ cause: e, key: 'historyFailed' });
    }
  }

  return (
    <details
      className="translation-panel"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>{t('editTranslation')}</summary>
      <form className="translation-form" onSubmit={(event) => void save(event)}>
        <p>
          {t('pageStatus', {
            status: t(record.page?.reviewed ? 'reviewed' : 'common:reading.translationDraft'),
          })}
        </p>
        <details
          className="translation-source-panel"
          open={record.stale || !record.page || undefined}
          data-stale={record.stale || undefined}
        >
          <summary>{sourceHeading}</summary>
          <div
            className="translation-source-body"
            role="region"
            aria-label={sourceHeading}
            tabIndex={0}
          >
            {record.stale ? (
              <MarkdownDiff
                before={record.page?.source_markdown ?? ''}
                after={record.current_source ?? ''}
              />
            ) : (
              <pre className="translation-source" lang={corpusLanguageTag(work.language)}>
                <code>{record.current_source}</code>
              </pre>
            )}
          </div>
        </details>
        {open && (
          <MarkdownEditor
            textareaLabel={t('translationMarkdown')}
            initialContent={initial}
            onChange={setText}
            onSubmit={() => void save()}
            imageUrl={scan?.scan_restricted ? undefined : scan?.preview_url}
            sanitizeUntrustedContent
          />
        )}
        {record.stale && (
          <label>
            <input
              type="checkbox"
              checked={rechecked}
              onChange={(e) => setRechecked(e.target.checked)}
            />{' '}
            {t('rechecked')}
          </label>
        )}
        <label>
          <input
            type="checkbox"
            checked={reviewed}
            onChange={(e) => setReviewed(e.target.checked)}
          />{' '}
          {t('pageReviewed')}
        </label>
        <button className="btn btn-primary" disabled={busy || !text.trim()}>
          {t('saveTranslation')}
        </button>
        {error && <p role="alert">{error}</p>}
      </form>
      {record.page && (
        <details
          onToggle={(event) => {
            if (event.currentTarget.open && !versions) void loadVersions();
          }}
        >
          <summary>{t('history')}</summary>
          <ol className="translation-history">
            {versions?.map((version) => (
              <li key={version.revision}>
                <details>
                  <summary>
                    {t('version', {
                      number: version.revision,
                      date: formatLongDate(version.edited_at, i18n.language),
                      author: version.manual
                        ? t('versionEditor', { name: version.editor })
                        : t('machine'),
                    })}
                  </summary>
                  <pre className="translation-source">{version.content_markdown}</pre>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setInitial(version.content_markdown);
                      setText(version.content_markdown);
                    }}
                  >
                    {t('restoreVersion')}
                  </button>
                </details>
              </li>
            ))}
          </ol>
        </details>
      )}
    </details>
  );
}
