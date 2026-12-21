import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState, type MouseEventHandler } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { documentCatalogApi } from '../services/api';
import { canEdit, useAuth } from '../hooks/useAuth';
import type { CatalogItem, PublicDocumentCatalog } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import {
  documentCatalogPath,
  documentPath,
  publishedDocumentSectionPath,
} from '../utils/documentPaths';
import { documentOriginLabel } from '../utils/documentLabels';
import { isPlainClick } from '../utils/plainClick';
import { DocumentCatalogDictionaries } from '../components/DocumentCatalogDictionaries';
import './DocumentList.css';

const pageSize = 50;

function CatalogCard({
  item,
  section,
  selected,
  onFilter,
}: {
  item: CatalogItem;
  section?: string;
  selected?: string;
  onFilter: MouseEventHandler<HTMLAnchorElement>;
}) {
  const { t, i18n } = useTranslation('articles');
  const [expanded, setExpanded] = useState(false);
  const match = item.concepts.find(({ slug }) => slug === selected);
  const featured = item.concepts.slice(0, 3);
  if (match && !featured.includes(match)) featured.splice(2, 1, match);
  const concepts = expanded ? item.concepts : featured;
  return (
    <article className="document-card">
      {item.sections.length > 0 && (
        <p className="document-card-sections">
          {item.sections.map(({ title }) => title).join(' · ')}
        </p>
      )}
      <h3>
        <Link to={documentPath(item)}>{item.title}</Link>
      </h3>
      <p className="document-card-origin">
        <span>{documentOriginLabel(item.author_nickname, t)}</span>
        {' · '}
        <span>
          {t('publishedAt', {
            date: new Date(item.published_at).toLocaleDateString(i18n.language),
          })}
        </span>
      </p>
      {concepts.length > 0 && (
        <ul className="document-card-concepts">
          {concepts.map((concept) => (
            <li key={concept.slug}>
              <Link
                to={documentCatalogPath({ section, concept: concept.slug })}
                onClick={onFilter}
                aria-current={concept.slug === selected ? 'true' : undefined}
              >
                {concept.is_primary ? <strong>{concept.title}</strong> : concept.title}
              </Link>
            </li>
          ))}
          {item.concepts.length > 3 && (
            <li>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded
                  ? t('catalog.fewer')
                  : t('catalog.more', { count: item.concepts.length - 3 })}
              </button>
            </li>
          )}
        </ul>
      )}
      {match?.question && <p className="document-catalog-question">{match.question}</p>}
      {match?.heading_id && (
        <Link to={publishedDocumentSectionPath(item, match.heading_id)}>
          {t('catalog.readAnswer')}
        </Link>
      )}
    </article>
  );
}

export const DocumentList: React.FC = () => {
  const { t } = useTranslation('articles');
  const { isAuthenticated, user } = useAuth();
  const [query] = useSearchParams();
  const { key } = useLocation();
  const section = query.get('section') ?? undefined;
  const concept = query.get('concept') ?? undefined;
  const offsetParam = query.get('offset') ?? undefined;
  const offset = Number(offsetParam ?? 0);
  const [refresh, setRefresh] = useState(0);
  const request = JSON.stringify([section, concept, offsetParam, refresh]);
  const [state, setState] = useState<{
    request: string;
    catalog?: PublicDocumentCatalog;
    error?: unknown;
  }>();
  const [conceptsOpen, setConceptsOpen] = useState(false);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const focusResults = useRef(false);

  useEffect(() => {
    let active = true;
    documentCatalogApi
      .list({ section, concept, offset: offsetParam })
      .then(({ data }) => {
        if (active) setState({ request, catalog: data });
      })
      .catch((error: unknown) => {
        if (active) setState((previous) => ({ request, catalog: previous?.catalog, error }));
      });
    return () => {
      active = false;
    };
  }, [request, section, concept, offsetParam]);

  const loading = state?.request !== request;
  const catalog = state?.catalog;
  const current = loading || state?.error ? undefined : catalog;
  const selected = current?.concepts.find(({ slug }) => slug === concept);

  useEffect(() => {
    if (!loading && focusResults.current) {
      focusResults.current = false;
      resultsHeading.current?.focus();
    }
  }, [loading, request, key]);

  const filter: MouseEventHandler<HTMLAnchorElement> = (event) => {
    if (!isPlainClick(event)) return;
    focusResults.current = true;
    setConceptsOpen(false);
  };

  return (
    <div className="document-list-container">
      <div className="document-list-header">
        <h1>{t('common:nav.articles')}</h1>
        {isAuthenticated && (
          <Link to="/documents/new" className="create-document-button">
            {t('create')}
          </Link>
        )}
      </div>
      {canEdit(user) && (
        <DocumentCatalogDictionaries onChanged={() => setRefresh((value) => value + 1)} />
      )}

      {catalog && (
        <nav className="document-catalog-sections" aria-label={t('catalog.sections')}>
          <Link to="/documents" onClick={filter} aria-current={section ? undefined : 'true'}>
            {t('catalog.all')} <span>{catalog.all_count}</span>
          </Link>
          {catalog.sections.map(({ slug, title, count }) => (
            <Link
              key={slug}
              to={documentCatalogPath({ section: slug })}
              onClick={filter}
              aria-current={section === slug ? 'true' : undefined}
            >
              {title} <span>{count}</span>
            </Link>
          ))}
        </nav>
      )}

      <div
        className={
          catalog?.concepts.length
            ? 'document-catalog-layout has-concepts'
            : 'document-catalog-layout'
        }
      >
        {Boolean(catalog?.concepts.length) && (
          <aside className="document-catalog-facets">
            <button
              type="button"
              className="btn btn-secondary document-catalog-facet-toggle"
              aria-expanded={conceptsOpen}
              aria-controls="document-concept-filters"
              onClick={() => setConceptsOpen(!conceptsOpen)}
            >
              {t('catalog.chooseConcept')}
            </button>
            <nav
              id="document-concept-filters"
              aria-label={t('catalog.conceptsInCatalog')}
              className={conceptsOpen ? 'is-open' : undefined}
            >
              <h2>{t('catalog.conceptsInCatalog')}</h2>
              {concept && (
                <Link to={documentCatalogPath({ section })} onClick={filter}>
                  {t('catalog.clear')}
                </Link>
              )}
              <ul>
                {catalog?.concepts.map(({ slug, title, count }) => (
                  <li key={slug}>
                    <Link
                      to={documentCatalogPath({ section, concept: slug })}
                      onClick={filter}
                      aria-current={slug === concept ? 'true' : undefined}
                    >
                      {title} <span>{count}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          </aside>
        )}
        <section className="document-catalog-results" aria-busy={loading}>
          <h2
            ref={resultsHeading}
            tabIndex={-1}
            className={selected ? undefined : 'document-catalog-result-label'}
          >
            {selected?.title ?? t('catalog.results')}
          </h2>
          {selected && (
            <Link to={documentCatalogPath({ section })} onClick={filter}>
              {t('catalog.clear')}
            </Link>
          )}
          {Boolean(current?.index_links.length) && (
            <nav className="document-catalog-index-links" aria-label={t('catalog.inIndex')}>
              <h3>{t('catalog.inIndex')}</h3>
              <ul>
                {current?.index_links.map(({ slug, title }) => (
                  <li key={slug}>
                    <Link to={`/concepts/${encodeURIComponent(slug)}`}>{title}</Link>
                  </li>
                ))}
              </ul>
            </nav>
          )}
          {loading && <p role="status">{t('listLoading')}</p>}
          {!loading && Boolean(state?.error) && (
            <div role="alert" className="error-message">
              {apiErrorMessage(state?.error, t('listFailed'))}
            </div>
          )}
          {current && current.items.length === 0 && (
            <div className="empty-state">
              <p>{t(section || concept || offset ? 'catalog.emptyFilter' : 'listEmpty')}</p>
              {(section || concept || offset > 0) && (
                <Link to="/documents" onClick={filter}>
                  {t('catalog.reset')}
                </Link>
              )}
            </div>
          )}
          {current && current.items.length > 0 && (
            <div className="documents-grid">
              {current.items.map((item) => (
                <CatalogCard
                  key={item.id}
                  item={item}
                  section={section}
                  selected={concept}
                  onFilter={filter}
                />
              ))}
            </div>
          )}
          {current && (offset > 0 || current.total > pageSize) && (
            <nav className="document-catalog-pages" aria-label={t('catalog.pages')}>
              {offset > 0 && (
                <Link
                  to={documentCatalogPath({
                    section,
                    concept,
                    offset: Math.max(0, offset - pageSize),
                  })}
                  onClick={filter}
                >
                  {t('catalog.previous')}
                </Link>
              )}
              {offset + pageSize < current.total && (
                <Link
                  to={documentCatalogPath({ section, concept, offset: offset + pageSize })}
                  onClick={filter}
                >
                  {t('catalog.next')}
                </Link>
              )}
            </nav>
          )}
        </section>
      </div>
    </div>
  );
};
