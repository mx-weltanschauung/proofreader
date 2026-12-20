import { useEffect, useState, useRef } from 'react';
import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom';
import { documentsApi } from '../services/api';
import { useAuth, canEditDocument } from '../hooks/useAuth';
import { apiErrorMessage } from '../utils/apiError';
import { documentOriginLabel, documentStateLabel } from '../utils/documentLabels';
import { documentEditPath, documentPath } from '../utils/documentPaths';
import { DocumentAnnotations } from '../components/DocumentAnnotations';
import { DocumentToc } from '../components/DocumentToc';
import { ShareButton } from '../components/ShareButton';
import { ReadingProgressBar } from '../components/ProgressTicks';
import { useDocumentReadingTime } from '../hooks/useDocumentReadingTime';
import { useDocumentSections } from '../hooks/useDocumentSections';
import { useKatex } from '../hooks/useKatex';
import { readingTimeLabels } from '../utils/readingTime';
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
  const { nickname, slug } = useParams<{ nickname?: string; slug: string }>();
  const navigate = useNavigate();
  const { user, token } = useAuth();
  const [query] = useSearchParams();
  const edition = query.get('edition') ?? undefined;
  const requestKey = JSON.stringify([nickname, slug, edition, user?.id, user?.role, token]);
  const [loaded, setLoaded] = useState<{
    key: string;
    document?: DocumentViewData;
    error?: string;
  }>();
  const document = loaded?.key === requestKey ? loaded.document : undefined;
  const error = loaded?.key === requestKey ? loaded.error : undefined;
  const isLoading = loaded?.key !== requestKey;
  const contentRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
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
            error: apiErrorMessage(err, 'Не удалось загрузить статью'),
          });
      });
    return () => {
      active = false;
    };
  }, [nickname, slug, edition, requestKey]);

  const { sections, activeId } = useDocumentSections(contentRef, toolbarRef, document);
  useKatex(contentRef, [document, domVersion]);
  const time = useDocumentReadingTime(contentRef, toolbarRef, document ?? null, domVersion);
  const { totalReadingTime, remainingReadingTime } = readingTimeLabels(time);
  const readingPercent = totalReadingTime
    ? Math.floor(((time.totalWords - time.remainingWords) * 100) / time.totalWords)
    : null;

  useEffect(() => {
    const container = contentRef.current;
    if (!slug || !document || !container) return;
    const key = { nickname, slug };
    const pending = new WeakSet<HTMLElement>();
    let active = true;

    const expand = async (wrapper: HTMLElement, button: HTMLButtonElement, cutId: number) => {
      pending.add(wrapper);
      button.disabled = true;
      button.textContent = 'Загрузка…';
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
          if (Math.abs(offset) > 2) window.scrollBy({ top: offset, behavior: 'instant' });
          if (restoreFocus) {
            expanded.tabIndex = -1;
            expanded.focus({ preventScroll: true });
          }
        }
        setDomVersion((v) => v + 1);
      } catch (err: unknown) {
        if (!active || !container.contains(wrapper)) return;
        button.disabled = false;
        button.textContent = 'Развернуть здесь';
        const message = apiErrorMessage(err, 'Не удалось раскрыть вклейку');
        let notice = wrapper.querySelector<HTMLParagraphElement>('.document-cut-expand-error');
        if (!notice) {
          notice = window.document.createElement('p');
          notice.className = 'document-cut-expand-error';
          notice.setAttribute('role', 'status');
          button.closest('.document-cut-actions')?.after(notice);
        }
        notice.textContent = message;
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
    container.addEventListener('click', onClick);
    return () => {
      active = false;
      container.removeEventListener('click', onClick);
    };
  }, [nickname, slug, document, edition]);

  if (isLoading) {
    return <div className="loading-state">Загрузка статьи…</div>;
  }

  if (error || !document) {
    return (
      <div className="error-state">
        <div>{error || 'Статья не найдена'}</div>
        <Link to="/documents" className="back-link">
          ← К статьям
        </Link>
      </div>
    );
  }

  const editable = canEditDocument(user, document);

  return (
    <div className="document-view-container">
      {readingPercent !== null && <ReadingProgressBar percent={readingPercent} />}
      <article className="document-content">
        <div
          ref={toolbarRef}
          className={`document-view-header${remainingReadingTime || sections.length >= 2 ? ' is-sticky' : ''}`}
        >
          <Link to="/documents" className="back-link">
            ← К статьям
          </Link>
          {remainingReadingTime && (
            <span className="document-view-time-remaining">
              {readingPercent}% · {remainingReadingTime}
            </span>
          )}
          <div className="document-view-actions">
            <DocumentToc
              sections={sections}
              activeId={activeId}
              readingTimeReady={time.ready}
              contentRef={contentRef}
            />
            {/* Только опубликованный: неопубликованный разбор получатель
              ссылки открыл бы как 404 (documentVisibleTo на сервере). */}
            {document.published_at && (
              <ShareButton
                title={`${document.title}\u00a0— статья`}
                path={documentPath(document)}
              />
            )}
            {editable && (
              <button onClick={() => navigate(documentEditPath(document))} className="edit-button">
                Править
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
            <p className="document-state-label">{documentStateLabel(document)}</p>
          </div>
        )}

        {(document.edition === 'draft' ||
          (document.published_at &&
            !document.render_token &&
            document.edition === 'published')) && (
          <p>
            {document.edition === 'draft' && 'Черновик. '}
            {document.published_at && (
              <Link to={`${documentPath(document)}?edition=published`}>
                Открыть опубликованную статью
              </Link>
            )}
          </p>
        )}

        <header className="document-header">
          <h1>{document.title}</h1>
          {/* Несъёмная пометка происхождения: разбор читателя не выглядит
              редакционным материалом читальни. Показывается всегда, когда
              у разбора есть автор-читатель, — не часть UI, которую можно
              спрятать правкой формы. */}
          <p className="document-origin">{documentOriginLabel(document.author_nickname)}</p>
          <div className="document-meta">
            {totalReadingTime && <span>{totalReadingTime} чтения</span>}
            <span>Создана: {new Date(document.created_at).toLocaleDateString()}</span>
            {document.updated_at !== document.created_at && (
              <span>Изменена: {new Date(document.updated_at).toLocaleDateString()}</span>
            )}
          </div>
        </header>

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
