import { memo, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useReadingPrefs } from '../contexts/readingPrefsContext';
import { useKatex } from '../hooks/useKatex';
import { usePageSeams } from '../hooks/usePageSeams';
import type { CompositionMember } from '../services/compositions';
import type { ChapterPagesResponse, Work } from '../types';
import { languageName } from '../utils/compositionDisplay';
import { isPlainClick } from '../utils/plainClick';
import { pagePath } from '../utils/paths';
import { publicationCoordinates } from '../utils/publicationCoordinates';
import { measurePane } from './geometry';
import { preparePane } from './paneMarkup';
import { indexPane, type TextIndex } from './textIndex';
import type { ScrollPane } from './useLinkedScroll';
import '../components/ReadingSurface.css';

export type PaneData = { work: Work; response: ChapterPagesResponse };
export type PaneHandle = ScrollPane & { index: TextIndex };
type Props = {
  member: CompositionMember;
  data?: PaneData;
  failed?: boolean;
  onRetry?: () => void;
  onReady?: (id: number, pane: PaneHandle | undefined) => void;
  onGesture?: (id: number) => void;
};

const PanePages = memo(function PanePages({
  pages,
  work,
}: {
  pages: ReturnType<typeof preparePane>['pages'];
  work: Work;
}) {
  return pages.map((page) =>
    page.seamed && !page.html ? null : (
      <div
        key={page.pageNumber}
        data-page={page.pageNumber}
        tabIndex={-1}
        id={page.seamed ? undefined : page.id}
        className={`chapter-page-section${page.seamed ? ' is-seamed' : ''}`}
      >
        {!page.blank && !page.seamed && (
          <a
            className="page-marker"
            href={pagePath(work, page.pageNumber)}
            aria-label={`Страница ${page.label}`}
          >
            {page.label}
          </a>
        )}
        {page.closedChapter ? (
          <p data-parallel-apparatus>Полоса закрыта</p>
        ) : (
          <div className="page-html-content" dangerouslySetInnerHTML={{ __html: page.html }} />
        )}
      </div>
    ),
  );
});

export function ReadingPane({ member, data, failed, onRetry, onReady, onGesture }: Props) {
  const { publication, language } = member;
  const { i18n } = useTranslation();
  const { prefs } = useReadingPrefs();
  const scroll = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLDivElement>(null);
  const reference = useRef<HTMLElement | null>(null);
  const [note, setNote] = useState<string>();
  const prepared = useMemo(
    () => data && preparePane(data.response, data.work, `parallel-${publication.id}`),
    [data, publication.id],
  );
  const notes = useMemo(() => {
    const template = document.createElement('template');
    template.innerHTML = prepared?.footnotesHtml ?? '';
    return template.content;
  }, [prepared]);
  useKatex(content, [prepared]);
  useKatex(noteRef, [note]);
  usePageSeams(content, [prepared, prefs.pageNumbers]);
  useEffect(() => {
    if (!prepared || !content.current || !scroll.current || !onReady) return;
    const root = scroll.current;
    const text = content.current;
    const index = indexPane(text);
    onReady(publication.id, {
      root,
      content: text,
      index,
      measure: (marked) => measurePane(root, index, marked),
    });
    return () => onReady(publication.id, undefined);
  }, [prepared, onReady, publication.id]);

  useEffect(() => {
    if (note) noteRef.current?.focus({ preventScroll: true });
  }, [note]);

  function closeNote() {
    setNote(undefined);
    reference.current?.focus({ preventScroll: true });
  }

  function followLink(event: MouseEvent) {
    if (!isPlainClick(event)) return;
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
    if (!link) return;
    const fragment = decodeURIComponent(link.hash.slice(1));
    const target = notes.getElementById(fragment);
    if (target) {
      event.preventDefault();
      if (!note) reference.current = link;
      setNote((target.closest('li') ?? target).outerHTML);
    } else {
      const local = content.current?.querySelector<HTMLElement>(`#${CSS.escape(fragment)}`);
      event.preventDefault();
      if (note) closeNote();
      else if (local) {
        const root = scroll.current!;
        root.scrollTop += local.getBoundingClientRect().top - root.getBoundingClientRect().top;
        local.focus({ preventScroll: true });
      }
    }
  }

  return (
    <section
      className="parallel-pane"
      aria-label={publication.title}
      data-chapter-id={publication.id}
      onClick={followLink}
    >
      <header className="parallel-pane-heading">
        <h2>
          <Link to={publication.path} aria-label={`Открыть ${publication.title}`}>
            {publication.title}
          </Link>
        </h2>
        <div>
          {[languageName(language, i18n.language), publicationCoordinates(publication)]
            .filter(Boolean)
            .join(' · ')}
        </div>
      </header>
      <div
        className="parallel-pane-scroll"
        ref={scroll}
        onWheel={() => onGesture?.(publication.id)}
        onTouchStart={() => onGesture?.(publication.id)}
        onPointerDown={() => onGesture?.(publication.id)}
        onKeyDown={(event) => {
          if (
            ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(event.key)
          )
            onGesture?.(publication.id);
        }}
        tabIndex={0}
        aria-label={`Текст: ${publication.title}`}
      >
        {prepared && data ? (
          <article
            className={`chapter-content chapter-pages-content${prefs.pageNumbers ? ' show-page-info' : ''}`}
            ref={content}
            lang={language || undefined}
            dir="auto"
          >
            <PanePages pages={prepared.pages} work={data.work} />
            {!prepared.pages.length && <p>В&nbsp;публикации нет доступных полос.</p>}
          </article>
        ) : failed ? (
          <div className="parallel-pane-message">
            <p role="alert">Не удалось загрузить публикацию</p>
            <button type="button" className="btn btn-secondary" onClick={onRetry}>
              Повторить запрос
            </button>
          </div>
        ) : (
          <p className="parallel-pane-message" role="status">
            Загружаем публикацию…
          </p>
        )}
      </div>
      {prepared && <div className="parallel-guide" aria-hidden="true" />}
      {note && (
        <aside
          className="parallel-note"
          data-parallel-apparatus
          aria-label="Сноска"
          onKeyDown={(event) => {
            if (event.key === 'Escape') closeNote();
          }}
        >
          <button type="button" className="btn btn-secondary btn-sm" onClick={closeNote}>
            Вернуться к тексту
          </button>
          <div
            className="chapter-footnotes"
            ref={noteRef}
            tabIndex={0}
            lang={language}
            dangerouslySetInnerHTML={{ __html: note }}
          />
        </aside>
      )}
    </section>
  );
}
