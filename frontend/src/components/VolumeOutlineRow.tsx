import { useTranslation } from 'react-i18next';
import { useId, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import type { RowLinks } from '../utils/outlineTranslations';
import type { PageMapEntry, PageStatus, Work } from '../types';
import type { OutlineNode } from '../utils/volumeOutline';
import { readinessLabel, readinessSegments } from '../utils/pageReadiness';
import { splitAuthor } from '../utils/chapterAuthor';
import { pageRangeLabel } from '../utils/folio';
import { articleKindLabel } from '../utils/credits';
import { CreditLinks } from './CreditLinks';
import { PageCells } from './PageCells';
import { chapterPath, readPath } from '../utils/paths';
import { ReadLaterButton } from './ReadLaterButton';
import { OutlineTranslationLinks } from './OutlineTranslationLinks';
import './VolumeOutlineRow.css';

interface Props {
  node: OutlineNode;
  work: Work;
  pagesInRange: (start: number, end: number) => PageMapEntry[];
  editable: boolean;
  highlight: PageStatus | null;
  translations?: ReadonlyMap<number, RowLinks>;
  /** Выделяет место для авторов там, где они есть в оглавлении. */
  showAuthors: boolean;
  onToggle: (node: OutlineNode) => void;
}

/**
 * Отступ уровня. До четвёртого — полный, глубже сжимается: в томе 3 МиЭ дерево
 * доходит до одиннадцати уровней, и по 15px на каждый съело бы 150px слева от
 * заглавия. Со сжатием — 115px.
 */
function indent(level: number): number {
  return (Math.min(level, 4) - 1) * 15 + Math.max(0, level - 4) * 10;
}

export const VolumeOutlineRow: React.FC<Props> = ({
  node,
  work,
  pagesInRange,
  editable,
  highlight,
  showAuthors,
  translations,
  onToggle,
}) => {
  const { t: translateCommon } = useTranslation();
  const { t } = useTranslation('reader');
  const [cellsOpen, setCellsOpen] = useState(false);
  const rowId = useId();
  const subchaptersLabel = node.isOpen ? t('volume.hideChildren') : t('volume.showChildren');

  const { chapter } = node;
  const translation = translations?.get(chapter.id);
  const { author, title } = splitAuthor(chapter.title);
  // Метка вида, повторяющая заглавие («Выступление выступление» — речи на
  // сессии в ПЗМ 1933 № 3), ничего не добавляет: её нет.
  const kind = articleKindLabel(chapter.article_kind);
  const kindLabel =
    kind && kind.toLowerCase() !== title.trim().toLowerCase()
      ? articleKindLabel(chapter.article_kind, translateCommon)
      : '';
  const pages = pagesInRange(chapter.start_page, chapter.end_page);
  const segments = readinessSegments(pages);

  // На двух верхних уровнях работы доступны в списке заголовков.
  const Title = node.level === 1 ? 'h3' : node.level === 2 ? 'h4' : 'p';

  return (
    <li
      className="vol-toc-item"
      style={{ '--vol-toc-indent': `${indent(node.level)}px` } as CSSProperties}
    >
      <div className="vol-toc-row">
        <span className="vol-toc-tri">
          {node.hasChildren ? (
            <button
              type="button"
              className="vol-toc-tri-btn"
              aria-expanded={node.isOpen}
              aria-controls={`${rowId}-subchapters`}
              aria-label={`${subchaptersLabel}: ${title}`}
              title={subchaptersLabel}
              onClick={() => onToggle(node)}
            >
              <span aria-hidden="true">{node.isOpen ? '▾' : '▸'}</span>
            </button>
          ) : null}
        </span>

        <Title className={`vol-toc-title${node.level >= 3 ? ' is-deep' : ''}`}>
          <Link id={`toc-chapter-${chapter.id}`} to={chapterPath(work, chapter)}>
            {title}
          </Link>
          {kindLabel && <span className="vol-toc-kind">{kindLabel}</span>}
        </Title>

        <span className="vol-toc-meta">
          {showAuthors && (
            <span className="vol-toc-author">
              {chapter.credits?.length ? <CreditLinks credits={chapter.credits} /> : (author ?? '')}
            </span>
          )}

          <span className="vol-toc-act">
            <Link
              to={readPath(work, chapter.start_page)}
              className="vol-toc-read-link"
              aria-label={t('volume.readContinuousTitle', { title })}
            >
              {t('volume.readContinuous')}
            </Link>
            {!work.electronic && pages.length > 0 && (
              <button
                type="button"
                className="vol-toc-cells-btn"
                aria-expanded={cellsOpen}
                aria-controls={`${rowId}-pages`}
                aria-label={t('volume.choosePageTitle', { title })}
                onClick={() => setCellsOpen((open) => !open)}
              >
                {t('volume.choosePage')}
              </button>
            )}
            <ReadLaterButton
              target={{ kind: 'chapter', id: chapter.id }}
              title={title}
              compact="icon"
            />
          </span>

          <span className="vol-toc-pages">
            {pageRangeLabel(chapter.start_page, chapter.end_page, work, (from, to) =>
              from === to ? t('volume.scan', { page: from }) : t('volume.scans', { from, to }),
            )}
          </span>

          {/* Место под полоску занято всегда, даже когда сегментов нет: иначе
              правый край плясал бы от строки к строке. */}
          <span className="vol-toc-ready">
            {segments.length > 0 && (
              <span
                className="vol-toc-ready-bar"
                role="img"
                aria-label={readinessLabel(pages, translateCommon)}
              >
                {segments.map((segment) => (
                  <i
                    key={segment.status}
                    className={`vol-toc-ready-part is-${segment.modifier}`}
                    style={{ width: `${segment.share * 100}%` }}
                  />
                ))}
              </span>
            )}
          </span>
        </span>
      </div>

      {(translation || chapter.composition_id) && (
        <OutlineTranslationLinks
          row={translation}
          title={translation?.localTitle ?? title}
          compositionId={chapter.composition_id}
        />
      )}

      {pages.length > 0 && (
        <div className="vol-toc-cells" id={`${rowId}-pages`} hidden={!cellsOpen}>
          {cellsOpen && (
            <PageCells
              work={work}
              pages={pages}
              editable={editable}
              highlight={highlight}
              numbered
            />
          )}
        </div>
      )}

      {node.hasChildren && (
        <ul
          className="vol-toc-list"
          id={`${rowId}-subchapters`}
          hidden={node.children.length === 0}
        >
          {node.children.map((child) => (
            <VolumeOutlineRow
              key={child.chapter.id}
              node={child}
              work={work}
              pagesInRange={pagesInRange}
              editable={editable}
              highlight={highlight}
              translations={translations}
              showAuthors={showAuthors}
              onToggle={onToggle}
            />
          ))}
        </ul>
      )}
    </li>
  );
};
