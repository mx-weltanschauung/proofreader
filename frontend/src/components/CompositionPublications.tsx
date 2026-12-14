import { Link } from 'react-router-dom';
import {
  compositionPath,
  versionKinds,
  type Bibliography,
  type CompositionVersion,
  type CompositionMember,
  type CompositionSummary,
} from '../services/compositions';
import { publicationCoordinates } from '../utils/publicationCoordinates';
import './PublicationCatalog.css';

const languages = new Intl.DisplayNames('ru', { type: 'language' });

function compositionDate(value: string) {
  if (value.length < 7) return value;
  const [year, month, day] = value.split('-');
  const date = new Date(`${year}-${month}-${day ?? '01'}T00:00:00Z`);
  if (Number.isNaN(date.valueOf())) return value;
  const text = date.toLocaleDateString('ru', {
    timeZone: 'UTC',
    month: 'long',
    ...(day ? { day: 'numeric' } : {}),
  });
  return `${text} ${year} года`;
}

export function CompositionMetadata({ card }: { card: CompositionSummary }) {
  const values = [card.authors.map((a) => a.name).join(', '), compositionDate(card.date_text)];
  const text = values.filter(Boolean).join(' · ');
  return text && <div className="search-volume-meta">{text}</div>;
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

function languageName(code: string) {
  try {
    return languages.of(code) ?? code;
  } catch {
    return code;
  }
}

export function CompositionBibliographyDetails({ value }: { value: Bibliography }) {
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
      {original_language && <p>Язык оригинала&nbsp;— {languageName(original_language)}</p>}
      {written_date && <p>Написано&nbsp;— {compositionDate(written_date)}</p>}
      {first_published_date && (
        <p>Первая публикация&nbsp;— {compositionDate(first_published_date)}</p>
      )}
      {titles.length > 0 && (
        <ul className="composition-titles">
          {titles.map(({ language, title }, i) => (
            <li key={i}>
              {title} · {languageName(language)}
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
}: {
  publications: CompositionMember[];
  versions?: CompositionVersion[];
}) {
  if (!versions?.length) return <PublicationRows publications={publications} />;
  const chapters = new Map(publications.map((p) => [p.publication.id, p.publication]));
  const byVersion = new Map<number, CompositionMember[]>();
  for (const publication of publications) {
    const id = publication.version_id;
    if (id === undefined) continue;
    const group = byVersion.get(id);
    if (group) group.push(publication);
    else byVersion.set(id, [publication]);
  }
  const names = new Map(versions.map((v) => [v.id, v.title || versionKinds[v.kind]]));
  return versions.map((v) => {
    const group = byVersion.get(v.id);
    if (!group) return null;
    const name = names.get(v.id);
    return (
      <section key={v.id} className="composition-version" aria-label={name}>
        <h3>{name}</h3>
        <p className="search-volume-meta">
          {[
            languageName(v.language),
            v.title && versionKinds[v.kind],
            v.edition_label,
            v.in_house && 'Работа Читальни',
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {v.contributors.length > 0 && (
          <p>
            {v.contributors
              .map(
                (credit) =>
                  `${credit.role === 'translator' ? 'Перевод' : 'Редакция'}\u00a0— ${credit.printed}`,
              )
              .join(' · ')}
          </p>
        )}
        {v.sources.map((origin, i) => {
          const chapter = origin.chapter_id ? chapters.get(origin.chapter_id) : undefined;
          const sourceName = origin.version_id ? names.get(origin.version_id) : undefined;
          return (
            <p key={i}>
              Источник&nbsp;—{' '}
              {chapter ? <Link to={chapter.path}>{chapter.title}</Link> : sourceName}
              {(chapter || sourceName) && origin.citation && ' · '}
              {origin.citation}
            </p>
          );
        })}
        <PublicationRows publications={group} grouped />
      </section>
    );
  });
}

function PublicationRows({
  publications,
  grouped,
}: {
  publications: CompositionMember[];
  grouped?: boolean;
}) {
  return (
    <ul className="search-catalog-list publication-list">
      {publications.map((p) => {
        const labels = [
          !grouped && languageName(p.language),
          !grouped && p.kind === 'original_language' && 'Текст на языке оригинала',
          !grouped && p.kind === 'translation' && 'Перевод',
          p.extent === 'full' && 'Полный текст',
          p.extent === 'abridged' && 'Сокращённый текст',
          p.translator,
        ].filter(Boolean);
        const status = [
          p.closed && 'Источник закрыт',
          p.ineligible && 'Глава не подходит для привязки',
          p.stale && 'Нужна повторная сверка',
        ].filter(Boolean);
        return (
          <li key={p.publication.id}>
            <Link to={p.publication.path}>{p.publication.title}</Link>
            <div className="search-volume-meta">{publicationCoordinates(p.publication)}</div>
            {labels.length > 0 && <div className="search-volume-meta">{labels.join(' · ')}</div>}
            {status.length > 0 && <div>{status.join(' · ')}</div>}
          </li>
        );
      })}
    </ul>
  );
}
