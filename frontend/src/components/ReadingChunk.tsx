import { corpusLanguageTag } from '../utils/corpusLanguage';
import { useTranslation } from 'react-i18next';
import { memo, useCallback, useLayoutEffect, useRef, useMemo } from 'react';
import 'katex/dist/katex.min.css';
// Маршруты грузятся лениво, и Vite режет CSS по тем же чанкам: стили,
// объявленные в файле, который этот маршрут не импортирует, до него не
// доезжают. Разметка ниже держится на правилах ReadingSurface.css
// (.chapter-pages-content, .page-marker, пара подписей на кнопках панели) —
// поэтому импорт стоит здесь, а не подразумевается соседом. Сторож —
// readingStyles.guard.test.ts.
import './ReadingSurface.css';
import './ReadingChunk.css';

import type { ReadingChunkData } from '../utils/readingLayout';
import { PagesWithGaps } from './PagesWithGaps';
import { ClosedPageNote } from './ClosedPageNote';
import { NoteScans } from './NoteScans';
import { useKatex } from '../hooks/useKatex';
import { useNoteXrefs } from '../hooks/useNoteXrefs';
import { useFootnotePreview } from '../hooks/useFootnotePreview';
import { usePageSeams, useSeamLanguage } from '../hooks/usePageSeams';
import { isPlainClick } from '../utils/plainClick';
import { jumpToAnchor } from '../utils/anchorNav';
import { highlightTerms as markSearchHits } from '../utils/searchHighlight';
import { trailingParagraph, type SeamMarker } from '../utils/stitchPages';
import { pageAnchorId } from '../utils/pageAnchor';
import type { FolioSource } from '../utils/folio';

const PageHtml = memo(function PageHtml({ html, className }: { html: string; className: string }) {
  return <div className={className} dangerouslySetInnerHTML={{ __html: html }} />;
});

const PageText = memo(function PageText({
  html,
  updatedParagraph,
}: {
  html: string;
  updatedParagraph?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const htmlProp = useMemo(() => ({ __html: html }), [html]);

  useLayoutEffect(() => {
    if (updatedParagraph === undefined) return;
    // Только конечный абзац может принять текст следующей полосы. Остальные
    // блоки сохраняют DOM с формулами, подсветкой и выделением читателя.
    const paragraph = root.current && trailingParagraph(root.current);
    if (paragraph) paragraph.outerHTML = updatedParagraph;
  }, [html, updatedParagraph]);

  return <div ref={root} className="page-html-content" dangerouslySetInnerHTML={htmlProp} />;
});

export interface ReadingChunkProps {
  sectionTitleFor?: (pageNumber: number) => string | undefined;
  data: ReadingChunkData;
  /**
   * Работа-источник: id нужен указателю примечаний, остальное — колонцифре.
   * slug — тот же хвост адреса, что и у ссылок читальни; без него
   * перекрёстная ссылка на примечание выйдет голым номером (легально, но
   * хуже, если слаг под рукой).
   */
  work: FolioSource & { id: number; slug?: string; language?: string };
  marker: SeamMarker;
  /** Показывать ли маркеры печатных номеров: тумблер живёт в панели потока. */
  showPageInfo: boolean;
  /** Леммы запроса для подсветки. */
  highlightTerms?: string[];
}

function followFootnote(event: React.MouseEvent): void {
  if (!isPlainClick(event) || !(event.target instanceof Element)) return;
  const href = event.target
    .closest('sup.footnote-ref a, a.fn-back, a.footnote-return')
    ?.getAttribute('href');
  if (!href?.startsWith('#')) return;

  // Переход на #fn вызвал бы popstate с текущей полосой из адресной строки,
  // и роутер открыл бы поток заново. Обе цели уже есть в загруженном тексте.
  event.preventDefault();
  const target = document.getElementById(href.slice(1));
  if (!target) return;
  if (!target.hasAttribute('tabindex')) target.tabIndex = -1;
  jumpToAnchor(target.id);
}

/** Эффекты окна обновляются, когда меняется HTML его незавершённого абзаца. */
export const ReadingChunk = memo(function ReadingChunk({
  data: { pages, stitched, initialHtml, updatedParagraphs, hiddenSpans },
  work,
  marker,
  sectionTitleFor,
  showPageInfo,
  highlightTerms,
}: ReadingChunkProps) {
  const language = useTranslation().i18n.language;
  const textLanguage = corpusLanguageTag(work.language);
  const rootRef = useRef<HTMLDivElement>(null);

  useKatex(rootRef, [stitched]);
  useNoteXrefs(rootRef, work.id, work.slug, [stitched]);
  useFootnotePreview(rootRef, [stitched]);
  // Адрес маркера — адрес самого потока (/works/{id}/read/{N}), поэтому
  // переход по нему пересобрал бы поток с этой полосы и выбросил всё
  // загруженное. Читателю нужна ссылка, которую можно скопировать и
  // переслать, а не прыжок: адрес в строке правится на месте.
  const markPlace = useCallback((href: string) => {
    window.history.replaceState(window.history.state, '', href);
  }, []);

  usePageSeams(rootRef, [stitched], markPlace);
  useSeamLanguage(rootRef, stitched, marker.label, language);
  useLayoutEffect(() => {
    if (!highlightTerms?.length) return;
    // Подсветка меняет текстовые узлы. Наносим её до восстановления
    // прокрутки и выделения в ReadingPosition.
    rootRef.current?.querySelectorAll<HTMLElement>('.page-html-content').forEach((el) => {
      markSearchHits(el, highlightTerms);
    });
  }, [highlightTerms, stitched]);

  return (
    // .chapter-pages-content переиспользует типографику читалки
    // (шрифт/кегль/отбивка из настроек, показ .page-marker по
    // .show-page-info) из ReadingSurface.css — заводить её копию здесь
    // означало бы держать сорок строк CSS в двух местах.
    <div
      ref={rootRef}
      onClick={followFootnote}
      className={`reading-chunk chapter-pages-content ${showPageInfo ? 'show-page-info' : ''}`}
      lang={textLanguage}
      dir={textLanguage === 'ru' ? undefined : 'auto'}
    >
      <PagesWithGaps
        pages={pages}
        spans={hiddenSpans}
        label={(number) => marker.text?.(number) || String(number)}
        renderPage={(page, i) => {
          const { html, seamed } = stitched[i];
          // Полоса уехала в предыдущую целиком, и своих сносок у неё нет:
          // рисовать нечего, якорь и маркер уже стоят на шве.
          if (seamed && html === '' && !page.notes_html) return null;
          return (
            <div
              key={page.page_number}
              // У склеенной полосы якорь на шве: второй такой же id увёл бы
              // прокрутку на абзац ниже настоящего начала страницы.
              id={seamed ? undefined : pageAnchorId(page.page_number)}
              className={`chapter-page-section ${seamed ? 'is-seamed' : ''}`}
              // data-page ставится и на склеенной секции: её остаток текста
              // принадлежит этой же полосе, а id у неё уже занят швом. По
              // этому атрибуту выделение цитаты узнаёт полосу — то же, что
              // уже делает шов.
              data-page={page.page_number}
              tabIndex={-1}
            >
              {/* Пустая полоса не рисует ничего, и её секция схлопывается в
              нулевую высоту: маркер сел бы ровно на номер следующей
              страницы. Поэтому пустые остаются без номера, а не двигают
              текст. */}
              {work.electronic && sectionTitleFor?.(page.page_number) && (
                <h2>{sectionTitleFor(page.page_number)}</h2>
              )}
              {!work.electronic && !page.blank && !seamed && (
                // Не <Link>: переход остался бы переходом. Настоящая ссылка с
                // адресом нужна ради контекстного меню («копировать адрес
                // ссылки») и модификаторов — их обычный клик и пропускает.
                <a
                  href={marker.href(page.page_number)}
                  className="page-marker"
                  aria-label={marker.label(page.page_number)}
                  lang={language}
                  onClick={(event) => {
                    if (!isPlainClick(event)) return;
                    event.preventDefault();
                    markPlace(marker.href(page.page_number));
                  }}
                >
                  {marker.text?.(page.page_number) ?? page.page_number}
                </a>
              )}
              {(page.closed_chapter || page.hidden) && (
                <ClosedPageNote chapter={page.closed_chapter} hidden={page.hidden} />
              )}
              <PageText
                html={initialHtml[i]}
                updatedParagraph={updatedParagraphs?.[page.page_number]}
              />
              {page.notes_html && (
                // chapter-footnotes — тот же класс, что у блока сносок внизу
                // главы: всё их оформление (кегль заголовка, список без
                // буллетов, отбивка обратной ссылки, scroll-margin-top под
                // липкой панелью) написано в ReadingSurface.css от него.
                // Своё имя остаётся только ради положения блока.
                <PageHtml
                  className="reading-chunk-notes chapter-footnotes"
                  html={page.notes_html}
                />
              )}
            </div>
          );
        }}
      />
      <NoteScans containerRef={rootRef} work={work} revision={stitched} />
    </div>
  );
});
