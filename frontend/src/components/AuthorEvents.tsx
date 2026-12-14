import { Link, useLocation } from 'react-router-dom';
import { authorBibliographyApi } from '../services/authorBibliography';
import { compositionPath } from '../services/compositions';
import { chapterPath, eventPath } from '../utils/paths';
import { useAuthorListing } from '../hooks/useAuthorListing';
import { AuthorFilters, AuthorListingStatus, AuthorPagination } from './AuthorFilters';
import { ClosedBadge } from './ClosedBadge';

export function AuthorEvents({ slug, name }: { slug: string; name: string }) {
  const { pathname, search } = useLocation();
  const listing = useAuthorListing(slug, 'events', authorBibliographyApi.events);
  const kind = listing.filters.get('kind_id') ?? '';
  const kinds = listing.options?.kinds ?? [];
  const events = listing.data?.events ?? [];
  return (
    <>
      <AuthorFilters
        filters={listing.filters}
        searchLabel="Событие, пункт или выступление"
        apply={listing.apply}
      >
        <label>
          Вид события
          <select
            name="kind_id"
            value={kind}
            onChange={(e) => listing.applyForm(e.currentTarget.form)}
          >
            <option value="">Все события</option>
            {kind && !kinds.some(({ id }) => String(id) === kind) && (
              <option key={kind} value={kind}>
                Выбранный вид
              </option>
            )}
            {kinds.map(({ id, title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
        </label>
      </AuthorFilters>
      <AuthorListingStatus
        error={listing.error}
        retry={listing.retry}
        loading="Загружаем события…"
        empty={listing.data ? listing.data.events.length === 0 && 'События не найдены' : ''}
      />
      {events.map((event, index) => {
        const path = eventPath(event.organization.slug, event.slug);
        const firstForOrganization = events[index - 1]?.organization.id !== event.organization.id;
        return (
          <section className="author-event" key={event.id}>
            {firstForOrganization && <h2>{event.organization.title}</h2>}
            <h3>
              <Link to={path}>{event.title}</Link>
            </h3>
            {event.dates && <p className="author-article-meta">{event.dates}</p>}
            {event.sections.map((section) => (
              <div className="author-event-section" key={section.position}>
                <Link to={`${path}#section-${section.position + 1}`}>{section.title}</Link>
                <ul>
                  {section.compositions.map((card) => (
                    <li key={card.id}>
                      <Link
                        to={compositionPath(card.id)}
                        state={{ authorReturnTo: pathname + search, authorName: name }}
                      >
                        {card.title}
                      </Link>
                      <ul className="author-event-sources">
                        {card.targets.map((target) => (
                          <li key={target.chapter_id}>
                            {target.label && <span>{target.label} · </span>}
                            <Link
                              aria-label={`Читать: ${target.title}`}
                              to={chapterPath({ id: target.work_id }, { id: target.chapter_id })}
                            >
                              Читать{card.targets.length > 1 && ` «${target.title}»`}
                            </Link>
                            {target.closed && <ClosedBadge />}
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        );
      })}
      <AuthorPagination previous={listing.previous} next={listing.next} />
    </>
  );
}
