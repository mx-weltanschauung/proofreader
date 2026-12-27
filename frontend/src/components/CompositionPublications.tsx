import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  availableForParallel,
  compositionPath,
  type Bibliography,
  type CompositionVersion,
  type CompositionMember,
  type CompositionSummary,
} from '../services/compositions';
import { authorPath, parallelPath } from '../utils/paths';
import { compositionDate, languageName } from '../utils/compositionDisplay';
import { publicationCoordinates } from '../utils/publicationCoordinates';
import './PublicationCatalog.css';

export function CompositionMetadata({ card }: { card: CompositionSummary }) {
  const { i18n } = useTranslation();
  const date = compositionDate(card.date_text, i18n.language);
  if (card.authors.every((author) => !author.slug)) {
    const text = [card.authors.map((author) => author.name).join(', '), date]
      .filter(Boolean)
      .join(' · ');
    return text && <div className="search-volume-meta">{text}</div>;
  }
  return (
    <div className="search-volume-meta">
      {card.authors.map((author, index) => (
        <span key={author.id}>
          {index > 0 && ', '}
          {author.slug ? (
            <Link to={authorPath({ slug: author.slug })}>{author.name}</Link>
          ) : (
            author.name
          )}
        </span>
      ))}
      {date && (card.authors.length > 0 ? ` · ${date}` : date)}
    </div>
  );
}

export function CompositionReference({
  card,
  state,
}: {
  card: CompositionSummary;
  state?: { returnTo: string };
}) {
  return (
    <>
      <Link to={compositionPath(card.id)} state={state}>
        {card.title}
      </Link>
      <CompositionMetadata card={card} />
    </>
  );
}

export function CompositionBibliographyDetails({ value }: { value: Bibliography }) {
  const { t, i18n } = useTranslation('compositions');
  const {
    original_language,
    original_title,
    written_date,
    first_published_date,
    reference,
    description,
    titles,
  } = value;
  return (
    <>
      {original_title && <p>{original_title}</p>}
      {original_language && (
        <p>
          {t('card.originalLanguage', { language: languageName(original_language, i18n.language) })}
        </p>
      )}
      {written_date && (
        <p>{t('card.written', { date: compositionDate(written_date, i18n.language) })}</p>
      )}
      {first_published_date && (
        <p>
          {t('card.firstPublished', { date: compositionDate(first_published_date, i18n.language) })}
        </p>
      )}
      {titles.length > 0 && (
        <ul className="composition-titles">
          {titles.map(({ language, title }, i) => (
            <li key={i}>
              {title} · {languageName(language, i18n.language)}
            </li>
          ))}
        </ul>
      )}
      {reference && <p className="composition-prose">{reference}</p>}
      {description && <p className="composition-prose">{description}</p>}
    </>
  );
}

export function CompositionPublications({
  publications,
  versions,
  compare,
}: {
  publications: CompositionMember[];
  versions?: CompositionVersion[];
  compare?: { id: number; from?: number };
}) {
  const { t, i18n } = useTranslation('compositions');
  const [picked, setPicked] = useState<number[]>([]);
  const eligible = publications.filter(availableForParallel);
  const selection = picked.filter((id) => eligible.some((p) => p.publication.id === id));
  const canChoose = compare && compare.from === undefined && eligible.length > 1;
  const comparison = (p: CompositionMember) => {
    if (!compare || !availableForParallel(p)) return null;
    const id = p.publication.id;
    if (compare.from !== undefined) {
      return <Link to={parallelPath(compare.id, compare.from, id)}>{t('parallel.read')}</Link>;
    }
    const selected = selection.includes(id);
    return (
      canChoose && (
        <label className="parallel-publication-choice">
          <input
            type="checkbox"
            aria-label={p.publication.title}
            checked={selected}
            disabled={selection.length === 2 && !selected}
            onChange={({ target }) =>
              setPicked(
                target.checked ? [...selection, id] : selection.filter((value) => value !== id),
              )
            }
          />
          {t('parallel.select')}
        </label>
      )
    );
  };
  const chapters = new Map(publications.map((p) => [p.publication.id, p.publication]));
  const byVersion = new Map<number, CompositionMember[]>();
  for (const publication of publications) {
    const id = publication.version_id;
    if (id === undefined) continue;
    const group = byVersion.get(id);
    if (group) group.push(publication);
    else byVersion.set(id, [publication]);
  }
  const names = new Map(versions?.map((v) => [v.id, v.title || t(`version.kind.${v.kind}`)]));
  const groups = versions?.map((v) => {
    const group = byVersion.get(v.id);
    if (!group) return null;
    const name = names.get(v.id);
    return (
      <section key={v.id} className="composition-version" aria-label={name}>
        <h3>{name}</h3>
        <p className="search-volume-meta">
          {[
            languageName(v.language, i18n.language),
            v.title && t(`version.kind.${v.kind}`),
            v.edition_label,
            v.in_house && t('version.inHouse'),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {v.contributors.length > 0 && (
          <p>
            {v.contributors
              .map((credit) => t(`version.credit.${credit.role}`, { name: credit.printed }))
              .join(' · ')}
          </p>
        )}
        {v.sources.map((origin, i) => {
          const chapter = origin.chapter_id ? chapters.get(origin.chapter_id) : undefined;
          const sourceName = origin.version_id ? names.get(origin.version_id) : undefined;
          return (
            <p key={i}>
              {t('version.sourcePrefix')}{' '}
              {chapter ? <Link to={chapter.path}>{chapter.title}</Link> : sourceName}
              {(chapter || sourceName) && origin.citation && ' · '}
              {origin.citation}
            </p>
          );
        })}
        <PublicationRows publications={group} comparison={comparison} grouped />
      </section>
    );
  });
  return (
    <>
      {canChoose && <p>{t('parallel.choose')}</p>}
      {versions?.length ? (
        groups
      ) : (
        <PublicationRows publications={publications} comparison={comparison} />
      )}
      {compare && selection.length === 2 && (
        <Link className="btn btn-primary" to={parallelPath(compare.id, selection[0], selection[1])}>
          {t('parallel.read')}
        </Link>
      )}
    </>
  );
}

function PublicationRows({
  publications,
  grouped,
  comparison,
}: {
  publications: CompositionMember[];
  grouped?: boolean;
  comparison: (publication: CompositionMember) => React.ReactNode;
}) {
  const { t, i18n } = useTranslation('compositions');
  return (
    <ul className="search-catalog-list publication-list">
      {publications.map((p) => {
        const labels = [
          !grouped && languageName(p.language, i18n.language),
          !grouped && p.kind === 'original_language' && t('version.originalLanguageText'),
          !grouped && p.kind === 'translation' && t('version.translation'),
          p.extent === 'full' && t('version.fullText'),
          p.extent === 'abridged' && t('version.abridged'),
          p.translator,
        ].filter(Boolean);
        const status = [
          p.closed && t('version.closed'),
          p.ineligible && t('version.ineligible'),
          p.stale && t('version.stale'),
        ].filter(Boolean);
        return (
          <li key={p.publication.id}>
            <Link to={p.publication.path}>{p.publication.title}</Link>
            <div className="search-volume-meta">
              {publicationCoordinates(p.publication, false, t)}
            </div>
            {labels.length > 0 && <div className="search-volume-meta">{labels.join(' · ')}</div>}
            {status.length > 0 && <div>{status.join(' · ')}</div>}
            {comparison(p)}
          </li>
        );
      })}
    </ul>
  );
}
