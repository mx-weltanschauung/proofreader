import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Link } from 'react-router-dom';
import type { Work } from '../types';
import type { OutlineTranslations, RowLinks } from '../utils/outlineTranslations';
import { translationPath } from '../utils/translationPaths';
import { OutlineTranslationLinks, OutlineReadLinks } from './OutlineTranslationLinks';
import './VolumeTranslationSummary.css';

function chapterLabel(row: RowLinks, t: TFunction) {
  const params = { title: row.localTitle };
  if (row.hostedOnly) return t('volume.translationHosted', params);
  if (row.direction === 'both') return t('volume.translationBoth', params);
  if (row.direction === 'reverse') return t('volume.translationOriginal', params);
  return t('volume.translationForward', params);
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
  const { t } = useTranslation('reader');
  return (
    <div className="volume-translation-chapter">
      <span>{chapterLabel(row, t)}</span>
      {onReveal ? (
        <button type="button" onClick={() => onReveal(id)}>
          {t('volume.revealTranslation')}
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
  const { t } = useTranslation('reader');
  const count = index.ordered.length;
  if (!count && !index.pages.length && !editable) return null;
  const chapter = (id: number) => (
    <SummaryChapter id={id} row={index.byChapter.get(id)!} onReveal={onReveal} />
  );

  return (
    <section className="volume-translations" aria-label={t('volume.translations')}>
      {count === 1 && chapter(index.ordered[0].id)}
      {count > 1 && (
        <details>
          <summary>{t('volume.translationChapters', { count })}</summary>
          <ul className="volume-translation-chapters">
            {index.ordered.map(({ id }) => (
              <li key={id}>{chapter(id)}</li>
            ))}
          </ul>
        </details>
      )}
      {index.pages.length > 0 && (
        <details>
          <summary>{t('volume.translationPages')}</summary>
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
                  {draft && (
                    <span className="outline-translation-status">
                      {' '}
                      · {t('common:reading.translationDraft')}
                    </span>
                  )}
                  {' · '}
                  <Link to={to}>
                    {label}
                    <span className="visually-hidden"> · «{title}»</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Link to={translationPath(work, 'new')}>{t('common:reading.addTranslation')}</Link>
        </div>
      )}
    </section>
  );
}
