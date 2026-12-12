import { Link } from 'react-router-dom';
import {
  compositionPath,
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

export function CompositionPublications({ publications }: { publications: CompositionMember[] }) {
  return (
    <ul className="search-catalog-list publication-list">
      {publications.map((p) => {
        const labels = [
          languageName(p.language),
          p.kind === 'original_language' && 'Текст на языке оригинала',
          p.kind === 'translation' && 'Перевод',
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
            <div className="search-volume-meta">{labels.join(' · ')}</div>
            {status.length > 0 && <div>{status.join(' · ')}</div>}
          </li>
        );
      })}
    </ul>
  );
}
