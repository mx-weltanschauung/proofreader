import { useTranslation } from 'react-i18next';
import { useEffect, useLayoutEffect, useState, useRef } from 'react';
import { useParams, Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { documentsApi } from '../services/api';
import { useAuth, canEdit, canEditDocument } from '../hooks/useAuth';
import { apiErrorMessage } from '../utils/apiError';
import { documentOriginLabel, documentStateLabel } from '../utils/documentLabels';
import {
  documentCatalogPath,
  documentEditPath,
  documentPath,
  documentSectionHash,
} from '../utils/documentPaths';
import { DocumentAnnotations } from '../components/DocumentAnnotations';
import { DocumentToc } from '../components/DocumentToc';
import { DownloadMenu } from '../components/DownloadMenu';
import { ShareButton } from '../components/ShareButton';
import { ReadingProgressBar } from '../components/ProgressTicks';
import { useDocumentReadingTime } from '../hooks/useDocumentReadingTime';
import { useDocumentSections } from '../hooks/useDocumentSections';
import { useKatex } from '../hooks/useKatex';
import { readingTimeLabels } from '../utils/readingTime';
import { DocumentCatalogEditor } from '../components/DocumentCatalogEditor';
import type { PublicCatalogLinks } from '../types';
import 'katex/dist/katex.min.css';
import './DocumentView.css';
// Стиль вклеек подключён здесь, а не в отдельном ленивом чанке: DocumentView
// уже грузится лениво (см. App.tsx), и стиль обязан приехать в том же чанке,
// что и разметка, которую он красит — иначе он до неё не доедет (память
// проекта: ленивые маршруты режут CSS).
import '../components/documentCut.css';

interface DocumentViewData {
  id: number;
  edition?: 'published' | 'draft';
  publication_revision?: number;
  version?: string;
  render_token?: string;
  catalog?: PublicCatalogLinks;
  slug: string;
  title: string;
  html_content: string;
  owner_id: number | null;
  author_nickname: string;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  // Поля состояния. Постороннему сервер гасит ТОЛЬКО review_status (тем же
  // documentForViewer, что гасит его в карточке) — приезжает "". А
  // was_published не гасится: по нему читатель отличает снятое от небывшего,
  // это публичное сведение. Полосу состояния это не путает — её рисует
  // только тот, кто вправе править.
  review_status: string;
  was_published: boolean;
  /** Черновик разошёлся с тем, что на людях: разбор опубликован, автор
   *  сохранил правку, но на проверку не отправил. Считает сервер — обе
   *  редакции есть только у него и только у того, кто вправе их видеть. */
  has_unpublished_changes: boolean;
}

export const DocumentView: React.FC = () => {
  const { t, i18n } = useTranslation('articles');
  const { nickname, slug } = useParams<{ nickname?: string; slug: string }>();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { user, token } = useAuth();
  const [query] = useSearchParams();
  const [catalogKey, setCatalogKey] = useState<string>();
  const [catalogRefresh, setCatalogRefresh] = useState(0);
  const edition = query.get('edition') ?? undefined;
  const requestKey = JSON.stringify([nickname, slug, edition, user?.id, user?.role, token]);
  const [loaded, setLoaded] = useState<{
    key: string;
    document?: DocumentViewData;
    failure?: { cause: unknown };
  }>();
  const document = loaded?.key === requestKey ? loaded.document : undefined;
  const error =
    loaded?.key === requestKey && loaded.failure
      ? apiErrorMessage(loaded.failure.cause, t('loadFailed'))
      : undefined;
  const isLoading = loaded?.key !== requestKey;
  const contentRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const cutErrors = useRef(new WeakMap<HTMLElement, unknown>());
  const [domVersion, setDomVersion] = useState(0);

  useEffect(() => {
    if (!slug) return;
    let active = true;
    const request = edition
      ? documentsApi.view({ nickname, slug }, edition)
      : documentsApi.view({ nickname, slug });
    void request
      .then(({ data }) => {
        if (active) setLoaded({ key: requestKey, document: data });
      })
      .catch((err: unknown) => {
        if (active)
          setLoaded({
            key: requestKey,
            failure: { cause: err },
          });
      });
    return () => {
      active = false;
    };
  }, [nickname, slug, edition, requestKey, catalogRefresh]);

  const { sections, activeId } = useDocumentSections(contentRef, toolbarRef, document);
  useKatex(contentRef, [document, domVersion]);
  const time = useDocumentReadingTime(contentRef, toolbarRef, document ?? null, domVersion);
  const { totalReadingTime, remainingReadingTime } = readingTimeLabels(time, {
    locale: i18n.language,
    belowMinute: t('timeBelowMinute'),
    done: t('timeDone'),
    remaining: (duration) => t('timeRemaining', { duration }),
  });
  const readingPercent = totalReadingTime
    ? Math.floor(((time.totalWords - time.remainingWords) * 100) / time.totalWords)
    : null;

  useEffect(() => {
    const container = contentRef.current;
    if (!slug || !document || !container) return;
    const key = { nickname, slug };
    const pending = new WeakSet<HTMLElement>();
    let active = true;

    const expand = async (
      wrapper: HTMLElement,
      button: HTMLButtonElement,
      cutId: number,
      fromAnnotation = false,
    ) => {
      pending.add(wrapper);
      button.disabled = true;
      button.textContent = i18n.t('common:loading.route');
      const occurrence = wrapper.dataset.cutOccurrence;
      try {
        const response =
          occurrence && document.version
            ? await documentsApi.cut(key, cutId, {
                occurrence,
                version: document.version,
                source_version: wrapper.dataset.cutVersion,
                edition,
              })
            : await documentsApi.cut(key, cutId);
        if (!active || !container.contains(wrapper)) return;
        const top = wrapper.getBoundingClientRect().top;
        const restoreFocus = window.document.activeElement === button;
        const previous = wrapper.previousElementSibling;
        const parent = wrapper.parentElement;
        wrapper.outerHTML = response.data.html;
        const expanded = previous ? previous.nextElementSibling : parent?.firstElementChild;
        if (expanded instanceof HTMLElement) {
          const offset = expanded.getBoundingClientRect().top - top;
          if (!fromAnnotation && Math.abs(offset) > 2)
            window.scrollBy({ top: offset, behavior: 'instant' });
          if (restoreFocus) {
            expanded.tabIndex = -1;
            expanded.focus({ preventScroll: true });
          }
        }
        setDomVersion((v) => v + 1);
      } catch (err: unknown) {
        if (!active || !container.contains(wrapper)) return;
        button.disabled = false;
        button.textContent = i18n.t('articles:cut.expand');
        const message = apiErrorMessage(err, i18n.t('articles:cut.expandFailed'));
        let notice = wrapper.querySelector<HTMLParagraphElement>('.document-cut-expand-error');
        if (!notice) {
          notice = window.document.createElement('p');
          notice.className = 'document-cut-expand-error';
          notice.setAttribute('role', 'status');
          button.closest('.document-cut-actions')?.after(notice);
        }
        cutErrors.current.set(notice, err);
        notice.textContent = message;
        setDomVersion((v) => v + 1);
      } finally {
        pending.delete(wrapper);
      }
    };

    const onClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || event.defaultPrevented) return;
      const body = event.target.closest('.document-cut-body');
      if (body) {
        // Сохраняем выделение для копирования и пометок. Ссылки и карточки
        // внутри цитаты обрабатывают нажатия сами.
        if (
          event.button !== 0 ||
          event.detail > 1 ||
          window.getSelection()?.isCollapsed === false ||
          event.target.closest(
            'a, button, input, textarea, select, label, summary, [role="button"], [contenteditable], .footnote-ref, .margin-note-host',
          )
        )
          return;
        // Штатная ссылка уже содержит точный адрес, target и rel.
        body
          .closest('.document-cut')
          ?.querySelector<HTMLAnchorElement>(
            ':scope > .document-cut-actions > a.document-cut-citation[target="_blank"]',
          )
          ?.click();
        return;
      }
      const button = event.target.closest<HTMLButtonElement>('.document-cut-expand');
      const wrapper = button?.closest<HTMLElement>('.document-cut');
      const cutId = Number(button?.dataset.cutId);
      if (!button || !wrapper || !cutId || pending.has(wrapper)) return;
      void expand(wrapper, button, cutId);
    };
    const expandAnnotation = (event: Event) => {
      const button = event.target;
      if (!(button instanceof HTMLButtonElement) || !button.matches('.document-cut-expand')) return;
      const wrapper = button.closest<HTMLElement>('.document-cut--trimmed');
      const cutId = Number(button.dataset.cutId);
      if (wrapper && cutId && !pending.has(wrapper)) void expand(wrapper, button, cutId, true);
    };
    container.addEventListener('annotation-expand', expandAnnotation);
    container.addEventListener('click', onClick);
    return () => {
      active = false;
      container.removeEventListener('click', onClick);
      container.removeEventListener('annotation-expand', expandAnnotation);
    };
  }, [nickname, slug, document, edition, i18n]);

  useLayoutEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    root.querySelectorAll<HTMLButtonElement>('.document-cut-expand').forEach((button) => {
      button.textContent = t(button.disabled ? 'common:loading.route' : 'cut.expand');
    });
    for (const [selector, key] of [
      ['.document-cut-new-tab', 'cut.newTab'],
      ['.document-cut--unavailable', 'cut.unavailable'],
      ['.document-cut--broken:not([data-cut-id])', 'cut.missing'],
    ]) {
      root.querySelectorAll<HTMLElement>(selector).forEach((node) => {
        node.textContent = t(key);
      });
    }
    root.querySelectorAll<HTMLElement>('.document-cut-expand-error').forEach((notice) => {
      notice.textContent = apiErrorMessage(cutErrors.current.get(notice), t('cut.expandFailed'));
    });
  }, [document, domVersion, t]);

  if (isLoading) {
    return <div className="loading-state">{t('loading')}</div>;
  }

  if (error || !document) {
    return (
      <div className="error-state">
        <div>{error || t('missing')}</div>
        <Link to="/documents" className="back-link">
          {t('back')}
        </Link>
      </div>
    );
  }

  const editable = canEditDocument(user, document);

  const answerParams = new URLSearchParams(query);
  if (document.edition) answerParams.set('edition', document.edition);
  const answerPath = pathname + (answerParams.size ? `?${answerParams}` : '');

  return (
    <div className="document-view-container">
      {readingPercent !== null && <ReadingProgressBar percent={readingPercent} />}
      <article className="document-content">
        <div
          ref={toolbarRef}
          className={`document-view-header${remainingReadingTime || sections.length >= 2 ? ' is-sticky' : ''}`}
        >
          <Link to="/documents" className="back-link">
            {t('back')}
          </Link>
          {remainingReadingTime && (
            <span className="document-view-time-remaining">
              {t('readingProgress', {
                percent: (readingPercent ?? 0) / 100,
                duration: remainingReadingTime,
              })}
            </span>
          )}
          <div className="document-view-actions">
            <DocumentToc
              sections={sections}
              activeId={activeId}
              readingTimeReady={time.ready}
              contentRef={contentRef}
            />
            <DownloadMenu
              href={`/api${documentPath(document)}/view/download${edition === 'published' ? '?edition=published' : ''}`}
              formats={['epub', 'fb2', 'pdf', 'html']}
              proofreading={false}
              withToken={Boolean(token) && edition !== 'published'}
            />
            {/* Только опубликованный: неопубликованный разбор получатель
              ссылки открыл бы как 404 (documentVisibleTo на сервере). */}
            {document.published_at && (
              <ShareButton
                title={t('shareTitle', { title: document.title })}
                path={documentPath(document)}
              />
            )}
            {canEdit(user) && document.edition === 'published' && document.published_at && (
              <button
                type="button"
                className="edit-button"
                onClick={() => setCatalogKey(requestKey)}
              >
                {t('catalog.editPublished')}
              </button>
            )}
            {editable && (
              <button onClick={() => navigate(documentEditPath(document))} className="edit-button">
                {t('edit')}
              </button>
            )}
          </div>
        </div>

        {/* Полоса состояния — тому, кто вправе править. Без неё автор видел
          здесь свой черновик и ничем не отличал его от публичного вида:
          ровно то различие, ради которого затеяна вся ветка, ему и не
          показывали. Слова — из общего словаря documentLabels, того же, что
          печатают форма правки и «моё»: разойтись им нельзя. */}
        {editable && document.edition !== 'published' && (
          <div className="document-state document-view-state">
            <p className="document-state-label">{documentStateLabel(document, t)}</p>
          </div>
        )}

        {(document.edition === 'draft' ||
          (document.published_at &&
            !document.render_token &&
            document.edition === 'published')) && (
          <p>
            {document.edition === 'draft' && t('draft')}
            {document.published_at && (
              <Link to={`${documentPath(document)}?edition=published`}>{t('showPublished')}</Link>
            )}
          </p>
        )}

        {canEdit(user) && document.edition === 'published' && catalogKey === requestKey && (
          <DocumentCatalogEditor
            id={document.id}
            edition="published"
            sourceVersion={document.version}
            onReloadSource={() => setCatalogRefresh((current) => current + 1)}
            onCancel={() => setCatalogKey(undefined)}
            onSaved={() => {
              setCatalogKey(undefined);
              setCatalogRefresh((current) => current + 1);
            }}
          />
        )}

        <header className="document-header">
          <h1>{document.title}</h1>
          {/* Несъёмная пометка происхождения: разбор читателя не выглядит
              редакционным материалом читальни. Показывается всегда, когда
              у разбора есть автор-читатель, — не часть UI, которую можно
              спрятать правкой формы. */}
          <p className="document-origin">{documentOriginLabel(document.author_nickname, t)}</p>
          <div className="document-meta">
            {totalReadingTime && <span>{t('readingTime', { duration: totalReadingTime })}</span>}
            <span>
              {t('createdAt', {
                date: new Date(document.created_at).toLocaleDateString(i18n.language),
              })}
            </span>
            {document.updated_at !== document.created_at && (
              <span>
                {t('editedAt', {
                  date: new Date(document.updated_at).toLocaleDateString(i18n.language),
                })}
              </span>
            )}
          </div>
        </header>

        {Boolean(document.catalog?.concepts.length) && (
          <details className="document-view-concepts" open>
            <summary>{t('catalog.conceptsInArticle')}</summary>
            <dl>
              {document.catalog?.concepts.map((concept) => {
                const hasHeading = sections.some(({ id }) => id === concept.heading_id);
                return (
                  <div key={concept.slug}>
                    <dt>
                      <Link to={documentCatalogPath({ concept: concept.slug })}>
                        {concept.is_primary ? <strong>{concept.title}</strong> : concept.title}
                      </Link>
                    </dt>
                    {(concept.question || hasHeading) && (
                      <dd>
                        {concept.question && <p>{concept.question}</p>}
                        {hasHeading && (
                          <Link to={answerPath + documentSectionHash(concept.heading_id)}>
                            {t('catalog.readAnswer')}
                          </Link>
                        )}
                      </dd>
                    )}
                  </div>
                );
              })}
            </dl>
          </details>
        )}

        <div
          ref={contentRef}
          className="document-html-content"
          dangerouslySetInnerHTML={{ __html: document.html_content || '' }}
        />
        {document.edition === 'published' &&
          document.render_token &&
          document.publication_revision && (
            <DocumentAnnotations
              key={`${requestKey}:${document.id}:${document.publication_revision}`}
              id={document.id}
              revision={document.publication_revision}
              renderToken={document.render_token}
              contentRef={contentRef}
              domVersion={domVersion}
            />
          )}
      </article>
    </div>
  );
};
