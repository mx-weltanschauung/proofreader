import { Link } from 'react-router-dom';
import type { Work } from '../types';
import type { OutlineTranslations, RowLinks } from '../utils/outlineTranslations';
import { translationPath } from '../utils/translationPaths';
import { plural } from '../utils/volumeLabel';
import { OutlineTranslationLinks, OutlineReadLinks } from './OutlineTranslationLinks';
import './VolumeTranslationSummary.css';

function chapterLabel(row: RowLinks) {
  const title = `«${row.localTitle}»`;
  if (row.hostedOnly) return `Страницы главы ${title} на\u00a0другом языке`;
  if (row.direction === 'both') return `Переводы и\u00a0оригиналы главы ${title}`;
  if (row.direction === 'reverse') return `Оригинал главы ${title}`;
  return `Перевод главы ${title}`;
}

function SummaryChapter({
  id,
  row,
  onReveal,
}: {
  id: number;
  row: RowLinks;
  onReveal?: (id: number) => void;
}) {
  return (
    <div className="volume-translation-chapter">
      <span>{chapterLabel(row)}</span>
      {onReveal ? (
        <button type="button" onClick={() => onReveal(id)}>
          {'Показать в\u00a0содержании'}
          <span className="visually-hidden"> · «{row.localTitle}»</span>
        </button>
      ) : (
        <OutlineTranslationLinks row={row} title={row.localTitle} />
      )}
    </div>
  );
}

export function VolumeTranslationSummary({
  work,
  index,
  editable,
  onReveal,
}: {
  work: Work;
  index: OutlineTranslations;
  editable: boolean;
  onReveal?: (id: number) => void;
}) {
  const count = index.ordered.length;
  if (!count && !index.pages.length && !editable) return null;
  const chapter = (id: number) => (
    <SummaryChapter id={id} row={index.byChapter.get(id)!} onReveal={onReveal} />
  );

  return (
    <section className="volume-translations" aria-label="Переводы и оригиналы">
      {count === 1 && chapter(index.ordered[0].id)}
      {count > 1 && (
        <details>
          <summary>
            {'Переводы и\u00a0оригиналы ·'}{' '}
            {plural(count, ['глава', 'главы', 'глав']).replace(' ', '\u00a0')}
          </summary>
          <ul className="volume-translation-chapters">
            {index.ordered.map(({ id }) => (
              <li key={id}>{chapter(id)}</li>
            ))}
          </ul>
        </details>
      )}
      {index.pages.length > 0 && (
        <details>
          <summary>Отдельные страницы</summary>
          <OutlineReadLinks links={index.pages} />
        </details>
      )}
      {editable && (
        <div className="volume-translation-manage">
          {index.manage.length > 0 && (
            <ul>
              {index.manage.map(({ key, title, label, to, draft }) => (
                <li key={key}>
                  {title}
                  {draft && <span className="outline-translation-status"> · Черновик</span>}
                  {' · '}
                  <Link to={to}>
                    {label}
                    <span className="visually-hidden"> · «{title}»</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Link to={translationPath(work, 'new')}>Добавить перевод</Link>
        </div>
      )}
    </section>
  );
}
