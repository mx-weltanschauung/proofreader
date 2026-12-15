import { useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { ClosedBadge } from './ClosedBadge';
import type { AuthorPortrait } from '../services/site';
import { cardCaption } from '../utils/editionCaption';
import type { HomeAuthor, HomeShelf } from '../utils/homeLayout';
import { authorPath, editionPath } from '../utils/paths';
import { plural, stripAuthorPrefix } from '../utils/volumeLabel';
import './HomeAuthors.css';

function editionLabel({ shortTitle, edition }: HomeShelf, name: string) {
  // У совместного собрания сохраняем обе фамилии.
  if (edition.authors?.length !== 1) return shortTitle;
  const prefix = name + '. ';
  if (shortTitle.startsWith(prefix)) return shortTitle.slice(prefix.length) || shortTitle;
  const rest = stripAuthorPrefix(shortTitle);
  const surname = name.split(/\s+/).pop();
  const byline = shortTitle.slice(0, shortTitle.length - rest.length).trim();
  return rest && byline.endsWith(` ${surname}.`) ? rest : shortTitle;
}

function Portrait({ portrait }: { portrait: AuthorPortrait }) {
  const [unavailable, setUnavailable] = useState(false);
  if (unavailable) return null;
  const framing = {
    '--portrait-x': `${portrait.x}%`,
    '--portrait-y': `${portrait.y}%`,
    '--portrait-scale': portrait.scale,
  } as CSSProperties;
  return (
    <span className="home-author-portrait" style={framing}>
      <img
        src={portrait.src}
        alt=""
        width={48}
        height={64}
        loading="lazy"
        decoding="async"
        onError={() => setUnavailable(true)}
      />
    </span>
  );
}

export function HomeAuthors({
  authors,
  portraits,
}: {
  authors: HomeAuthor[];
  portraits: ReadonlyMap<string, AuthorPortrait>;
}) {
  return (
    <div className="home-authors">
      {authors.map(({ person, editions, standaloneCount }) => {
        const portrait = portraits.get(person.slug);
        return (
          <article className="home-author" key={person.id}>
            <h3>
              <Link to={authorPath(person)}>
                {portrait && <Portrait key={portrait.src} portrait={portrait} />}
                <span className="home-author-name">{person.name}</span>
                <span className="home-author-arrow" aria-hidden="true">
                  →
                </span>
              </Link>
            </h3>
            <ul>
              {editions.map((shelf) => {
                const { edition, volumes, anchor } = shelf;
                // Один прежний якорь на издание, в карточке первого соавтора.
                const primary = edition.authors?.[0]?.id === person.id;
                return (
                  <li key={edition.id}>
                    <Link id={primary ? anchor : undefined} to={editionPath(edition)}>
                      {editionLabel(shelf, person.name)}
                    </Link>
                    <span className="home-author-count">
                      {cardCaption(volumes, edition.volumes_planned)}
                      {edition.closed && <ClosedBadge />}
                    </span>
                  </li>
                );
              })}
              {standaloneCount > 0 && (
                <li>
                  <Link to={`${authorPath(person)}?tab=works`}>
                    {plural(standaloneCount, [
                      'отдельное издание',
                      'отдельных издания',
                      'отдельных изданий',
                    ])}
                  </Link>
                </li>
              )}
            </ul>
          </article>
        );
      })}
    </div>
  );
}
